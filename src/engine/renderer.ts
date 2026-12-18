import type { Analysis } from './analyze';
import {
  BROW_STYLES,
  LENS_STYLES,
  LIP_STYLES,
  REGION_KINDS,
  RETOUCH_GROUPS,
  keysOf,
  type BrowStyle,
  type Edit,
  type Heal,
  type Makeup,
  type ParamKey,
  type Params,
  type PersonEdit,
  type Point,
  type Region,
  type Stroke,
} from './edit';
import {
  HEAL_RING,
  MAX_WARPS,
  buildWarps,
  curveTable,
  hslUniform,
  outputSize,
  outputToSource,
  outputToSourceMatrix,
  rimWeights,
  warpPoint,
} from './math';
import {
  MAX_FACES,
  MAX_REGIONS,
  STROKE_POINTS,
  isAuto,
  isPlain,
  personIndex,
  personOf,
  regionUniforms,
  settingsOf,
  strokeRuns,
  strokesToAdd,
} from './regions';
import { drawShapes } from './shapes';
import { peopleMask, protectionOf } from './protect';
import { SEASON_CONFIGS, seasonIndex, seasonUniforms, type Season } from './season';
import { SKIES, skyExtent, type Sky } from './sky';
import { BLUR, COLOR, FINAL, HEAL, HEAL_RIM, REGION, RETOUCH, SEASON, SKY, STROKE, VERTEX, WARP } from './shaders';

interface Texture {
  tex: WebGLTexture;
  w: number;
  h: number;
}
interface Target extends Texture {
  fbo: WebGLFramebuffer;
  half: boolean;
}
/** RGB pixels as half floats, for sources with more than 8 bits per channel. */
export interface DeepImage {
  width: number;
  height: number;
  half: Uint16Array;
}
/** RGBA bytes read back from the GPU. */
export interface Frame {
  data: Uint8Array;
  w: number;
  h: number;
}
type UniformValue = number | boolean | number[] | Float32Array | Texture;

/** Above this size intermediates drop to 8 bits so a full resolution export fits in GPU memory. */
const HALF_FLOAT_MAX_PIXELS = 14e6;
const RETOUCH_KEYS = keysOf(...RETOUCH_GROUPS).filter((k) => k !== 'texture');
/** Long side of the drawn eyebrows: finer than the masks, since single hairs show. */
const SHAPES_SIZE = 2048;
/** Long side of the masks of areas. Their edges are soft, and the AI's own masks are smaller still. */
const REGION_SIZE = 1536;
const CHANNEL = { skin: [1, 0, 0, 0], person: [0, 0, 1, 0], none: [0, 0, 0, 0] };

class Program {
  private program: WebGLProgram;
  private locations = new Map<string, WebGLUniformLocation | null>();
  private types = new Map<string, number>();
  private shaders: WebGLShader[];
  private checked = false;

  constructor(
    private gl: WebGL2RenderingContext,
    fragment: string,
  ) {
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return shader;
    };
    this.program = gl.createProgram()!;
    this.shaders = [compile(gl.VERTEX_SHADER, VERTEX), compile(gl.FRAGMENT_SHADER, fragment)];
    for (const shader of this.shaders) gl.attachShader(this.program, shader);
    gl.linkProgram(this.program);
  }

  /**
   * Asking how compiling went makes the page wait for it. Left until the first use, the
   * browser gets to compile all programs side by side, and an unused one costs nothing.
   */
  private check() {
    const { gl } = this;
    this.checked = true;
    for (const shader of this.shaders) {
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`);
      }
    }
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Program: ${gl.getProgramInfoLog(this.program)}`);
    }
    const count = gl.getProgramParameter(this.program, gl.ACTIVE_UNIFORMS) ?? 0;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(this.program, i)!;
      const name = info.name.replace('[0]', '');
      this.locations.set(name, gl.getUniformLocation(this.program, info.name));
      this.types.set(name, info.type);
    }
  }

  draw(target: Target | null, w: number, h: number, uniforms: Record<string, UniformValue>) {
    const { gl } = this;
    if (!this.checked) this.check();
    gl.useProgram(this.program);
    let unit = 0;
    for (const [name, value] of Object.entries(uniforms)) {
      const loc = this.locations.get(name);
      if (!loc) continue;
      if (typeof value === 'object' && 'tex' in value) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value.tex);
        gl.uniform1i(loc, unit++);
        continue;
      }
      const list = typeof value === 'object' ? value : [Number(value)];
      switch (this.types.get(name)) {
        case gl.FLOAT:
          gl.uniform1fv(loc, list);
          break;
        case gl.FLOAT_VEC2:
          gl.uniform2fv(loc, list);
          break;
        case gl.FLOAT_VEC3:
          gl.uniform3fv(loc, list);
          break;
        case gl.FLOAT_VEC4:
          gl.uniform4fv(loc, list);
          break;
        case gl.FLOAT_MAT3:
          gl.uniformMatrix3fv(loc, false, list);
          break;
        default:
          gl.uniform1i(loc, Number(list[0]));
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fbo ?? null);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

const hexToRgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** Renders one photo at a time. Expensive stages are cached until their inputs change. */
/** Pass as the area to `render` to show, in green, the part the seasons keep. */
export const KEEP_MARK = '#keep';

export class Renderer {
  readonly maxSize: number;
  private gl: WebGL2RenderingContext;
  private programs: Record<'blur' | 'rim' | 'heal' | 'retouch' | 'region' | 'sky' | 'season' | 'stroke' | 'warp' | 'color' | 'final', Program>;
  private targets = new Map<string, Target>();
  private blank: Texture;
  private curve: Texture;
  private source: Texture | null = null;
  private graded: Texture | null = null;
  private maskA: Texture | null = null;
  private maskB: Texture | null = null;
  private maskC: Texture | null = null;
  private maskD: Texture | null = null;
  /** How far down the frame the sky reaches. */
  private skyReach = 0;
  private skyImage: { texture: Texture; bitmap: ImageBitmap; version: number } | null = null;
  /** What the `skied` target was last drawn from. */
  private skied: { key: string; heals: Heal[] | null } = { key: '', heals: null };
  /** What the `seasoned` target was last drawn from: the season, and the version of the picture before it. */
  private seasoned = { key: '', version: -1 };
  /** The part the seasons keep (protect.ts): the people found, then with the strokes painted on it. */
  private keepBase: Uint8Array | null = null;
  private kept: { key: string; texture: Texture | null } = { key: '', texture: null };
  /** What `drawShapes` made for each style of eyebrow in use. */
  private shapes = new Map<BrowStyle, Texture>();
  /** Which version of the photo the skin under the eyebrows of a style was worked out for. */
  private bare = new Map<BrowStyle, number>();
  /** What each area's channel of the masks holds; `version` changes with their contents. */
  private areas: { slots: { base: string; strokes: Stroke[] }[]; version: number; warped: string } = {
    slots: [],
    version: 0,
    warped: '',
  };
  /** The masks for the frame last drawn, with the faces reshaped. None when no area is in use. */
  private areaMasks: Texture[] = [];
  private background: { texture: Texture; bitmap: ImageBitmap } | null = null;
  private analysis: Analysis | null = null;
  private halfFloat: boolean;
  private skinReady = false;
  private deepSource = false;
  /** Strokes already drawn into the `healed` target; `version` changes with its contents. */
  private healed: { done: Heal[]; version: number } = { done: [], version: 0 };
  private keys = { retouch: '', warp: '', local: '', bg: '' };

  constructor(readonly canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('Trình duyệt không hỗ trợ WebGL2. Hãy dùng Chrome, Edge hoặc Firefox mới.');
    this.gl = gl;
    this.halfFloat = !!gl.getExtension('EXT_color_buffer_float');
    this.maxSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 12000);
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.programs = {
      blur: new Program(gl, BLUR),
      rim: new Program(gl, HEAL_RIM),
      heal: new Program(gl, HEAL),
      retouch: new Program(gl, RETOUCH),
      region: new Program(gl, REGION),
      sky: new Program(gl, SKY),
      season: new Program(gl, SEASON),
      stroke: new Program(gl, STROKE),
      warp: new Program(gl, WARP),
      color: new Program(gl, COLOR),
      final: new Program(gl, FINAL),
    };
    this.blank = this.dataTexture(1, 1, new Uint8Array(4));
    this.curve = this.texture(256, 1);
  }

  get size(): [number, number] | null {
    return this.source && [this.source.w, this.source.h];
  }

  setSource(image: ImageBitmap | DeepImage) {
    const { gl } = this;
    const { width, height } = image;
    if (this.source) gl.deleteTexture(this.source.tex);
    this.graded = null;
    this.source = this.texture(width, height);
    this.healed.done = [];
    this.deepSource = 'half' in image;
    if ('half' in image) {
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGB16F, width, height);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGB, gl.HALF_FLOAT, image.half);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    this.setAnalysis(null);
  }

  setAnalysis(analysis: Analysis | null) {
    for (const mask of [this.maskA, this.maskB, this.maskC, this.maskD]) {
      if (mask) this.gl.deleteTexture(mask.tex);
    }
    for (const shapes of this.shapes.values()) this.gl.deleteTexture(shapes.tex);
    this.shapes.clear();
    this.bare.clear();
    this.areas.slots = [];
    this.areaMasks = [];
    this.analysis = analysis;
    this.maskA = analysis && this.dataTexture(analysis.w, analysis.h, analysis.maskA);
    this.maskB = analysis && this.dataTexture(analysis.w, analysis.h, analysis.maskB);
    this.maskC = analysis && this.dataTexture(analysis.w, analysis.h, analysis.maskC);
    this.maskD = analysis?.maskD ? this.dataTexture(analysis.w, analysis.h, analysis.maskD) : null;
    this.skyReach = analysis?.maskD ? skyExtent(analysis.maskD, analysis.w, analysis.h) : 0;
    this.skied = { key: '', heals: null };
    this.seasoned = { key: '', version: -1 };
    if (this.kept.texture) this.gl.deleteTexture(this.kept.texture.tex);
    this.kept = { key: '', texture: null };
    this.keepBase = null;
    this.skinReady = false;
    this.keys = { retouch: '', warp: '', local: '', bg: '' };
  }

  /** The kept part with these strokes painted on it, as a texture (red); null before the analysis. */
  private keepTexture(strokes: Stroke[]): Texture | null {
    const { analysis } = this;
    if (!analysis) return null;
    const key = JSON.stringify(strokes);
    if (this.kept.texture && this.kept.key === key) return this.kept.texture;
    this.keepBase ??= peopleMask(analysis);
    const { keep } = protectionOf(analysis, strokes, this.keepBase);
    const rgba = new Uint8Array(keep.length * 4);
    for (let i = 0; i < keep.length; i++) rgba[i * 4] = keep[i];
    if (this.kept.texture) this.gl.deleteTexture(this.kept.texture.tex);
    this.kept = { key, texture: this.dataTexture(analysis.w, analysis.h, rgba) };
    return this.kept.texture;
  }

  /** The picture a sky of kind 'image' is replaced with. */
  setSkyImage(bitmap: ImageBitmap | null) {
    if ((this.skyImage?.bitmap ?? null) === bitmap) return;
    const version = (this.skyImage?.version ?? 0) + 1;
    if (this.skyImage) this.gl.deleteTexture(this.skyImage.texture.tex);
    this.skyImage = null;
    if (!bitmap) return;
    const { gl } = this;
    const texture = this.texture(bitmap.width, bitmap.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    this.skyImage = { texture, bitmap, version };
  }

  setBackground(bitmap: ImageBitmap | null) {
    if (this.background?.bitmap === bitmap) return;
    if (this.background) this.gl.deleteTexture(this.background.texture.tex);
    this.background = null;
    if (!bitmap) return;
    const { gl } = this;
    const texture = this.texture(bitmap.width, bitmap.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    this.background = { texture, bitmap };
  }

  /**
   * `split` is the share of the width, from the left, that shows the original. `area` is the id
   * of a region to show in red.
   */
  render(edit: Edit, split = 0, area: string | null = null) {
    const src = this.source;
    if (!src) return;
    const { gl } = this;
    const [outW, outH] = outputSize(src.w, src.h, edit.crop);
    if (this.canvas.width !== outW || this.canvas.height !== outH) {
      this.canvas.width = outW;
      this.canvas.height = outH;
    }

    const long = Math.max(src.w, src.h);
    const aspect = [src.w / long, src.h / long];
    const retouched = this.retouch(this.season(this.swapSky(this.heal(src, edit.heals), edit.sky, aspect), edit.season, aspect), edit, aspect);
    const { image, mask, reshape } = this.warp(retouched, edit, aspect);
    this.areaMasks = this.drawAreas(edit.regions, area, aspect, reshape);
    this.graded = this.grade(image, mask, edit, aspect);
    this.finish(null, outW, outH, edit, split, area);
    if (gl.isContextLost()) {
      throw new Error('GPU hết bộ nhớ. Hãy tải lại trang hoặc xuất ảnh ở kích thước nhỏ hơn.');
    }
  }

  /**
   * A small copy of the frame last drawn by `render`, for the scopes. Pass the same edit.
   * `split` 0 reads the edited photo, 1 the original. Rows run bottom to top.
   */
  sample(edit: Edit, split: 0 | 1, long = 320): Frame | null {
    const src = this.source;
    if (!src || !this.graded) return null;
    const { gl } = this;
    const [outW, outH] = outputSize(src.w, src.h, edit.crop);
    const k = Math.min(1, long / Math.max(outW, outH));
    const w = Math.max(1, Math.round(outW * k));
    const h = Math.max(1, Math.round(outH * k));
    this.finish(this.target('scope', w, h, false), w, h, edit, split);
    const data = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return gl.isContextLost() ? null : { data, w, h };
  }

  private finish(target: Target | null, w: number, h: number, edit: Edit, split: number, area: string | null = null) {
    const src = this.source!;
    const { params } = edit;
    const [outW, outH] = outputSize(src.w, src.h, edit.crop);
    const slot = this.areaMasks.length
      ? edit.regions.slice(0, MAX_REGIONS).findIndex((r) => r.id === area && this.ready(r))
      : -1;
    const grain = 900 * Math.max(edit.crop.w, edit.crop.h);
    const keep = area === KEEP_MARK ? this.keepTexture(edit.season?.keep ?? []) : null;
    this.programs.final.draw(target, w, h, {
      u_img: this.graded!,
      u_src: src,
      u_matrix: outputToSourceMatrix(src.w, src.h, edit.crop),
      u_grainSize: [(grain * outW) / Math.max(outW, outH), (grain * outH) / Math.max(outW, outH)],
      u_vignette: params.vignette / 100,
      u_grain: params.grain / 100,
      u_split: split,
      u_area: this.areaMasks[slot >> 2] ?? this.blank,
      u_areaChannel: [0, 1, 2, 3].map((i) => Number(slot >= 0 && i === slot % 4)),
      u_keep: keep ?? this.blank,
      u_keepShown: keep ? 1 : 0,
    });
  }

  /** The photo position, in units of its long side, shown at (u, v) of the last kind of render. */
  locate(edit: Edit, u: number, v: number): Point | null {
    const src = this.source;
    if (!src) return null;
    const long = Math.max(src.w, src.h);
    const [x, y] = outputToSource(u, v, src.w, src.h, edit.crop);
    const warps = this.analysis ? buildWarps(this.analysis.faces, edit.params, this.peopleOf(edit)) : [];
    return warpPoint([(x * src.w) / long, (y * src.h) / long], warps);
  }

  /** Frees GPU memory but keeps the compiled programs. */
  release() {
    const { gl } = this;
    for (const t of this.targets.values()) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fbo);
    }
    this.targets.clear();
    this.healed.done = [];
    if (this.source) gl.deleteTexture(this.source.tex);
    this.source = null;
    this.graded = null;
    this.setAnalysis(null);
    this.setBackground(null);
    this.setSkyImage(null);
    this.canvas.width = this.canvas.height = 1;
  }

  destroy() {
    this.release();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  // -------------------------------------------------------------- stages

  private heal(src: Texture, heals: Heal[]): Texture {
    const { gl, healed, programs } = this;
    const { done } = healed;
    if (heals === done) return done.length ? this.targets.get('healed')! : src;
    healed.done = heals;
    healed.version++;
    this.skinReady = false;
    if (!heals.length) return src;

    const { w, h } = src;
    const long = Math.max(w, h);
    const size = [w, h];
    // A RAW source must not lose its extra bits here, however large it is.
    const out = this.target('healed', w, h, this.deepSource ? 'always' : true);
    // A new stroke only adds to the picture; anything else starts again from the photo.
    const added = done.length > 0 && done.every((s, i) => s === heals[i]);
    if (!added) programs.warp.draw(out, w, h, { u_img: src, u_aspect: [1, 1], u_count: 0 });

    for (const stroke of added ? heals.slice(done.length) : heals) {
      const radius = Math.max(stroke.r * long, 1);
      stroke.dabs.forEach((dab, i) => {
        const centre = [dab.x * long, dab.y * long];
        // Whole pixels keep the copied skin as sharp as the original.
        const shift = [dab.sx - dab.x, dab.sy - dab.y].map((d) => Math.round(d * long));
        const x0 = Math.max(0, Math.floor(centre[0] - radius));
        const y0 = Math.max(0, Math.floor(centre[1] - radius));
        const bw = Math.min(w, Math.ceil(centre[0] + radius)) - x0;
        const bh = Math.min(h, Math.ceil(centre[1] + radius)) - y0;
        if (bw <= 0 || bh <= 0) return;
        const rim = this.target('rim', HEAL_RING, 1);
        const shared = { u_img: out, u_size: size, u_centre: centre, u_shift: shift, u_radius: radius };
        programs.rim.draw(rim, HEAL_RING, 1, shared);
        const side = 2 ** Math.ceil(Math.log2(Math.max(bw, bh)));
        const patch = this.target('patch', side, side, this.deepSource ? 'always' : true);
        programs.heal.draw(patch, bw, bh, {
          ...shared,
          u_rim: rim,
          u_origin: [x0, y0],
          u_weight: rimWeights(stroke, i),
        });
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, patch.fbo);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, out.fbo);
        gl.blitFramebuffer(0, 0, bw, bh, x0, y0, x0 + bw, y0 + bh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      });
    }
    return out;
  }

  /** Own settings in the order of the faces found. */
  private peopleOf(edit: Edit): (PersonEdit | undefined)[] {
    if (!edit.people.length || !this.analysis) return [];
    return this.analysis.faces.slice(0, MAX_FACES).map((f) => settingsOf(edit, personOf(f)));
  }

  /** The faces as the shaders want them, to tell whose each place is. */
  private faceUniforms(who: number) {
    const faces = (this.analysis?.faces ?? []).slice(0, MAX_FACES);
    const list = new Float32Array(MAX_FACES * 3);
    faces.forEach(({ points, width }, i) => list.set([...points[1], width], i * 3));
    return { u_faces: list, u_faceCount: faces.length, u_who: who };
  }

  private retouch(src: Texture, edit: Edit, aspect: number[]): Texture {
    const { gl, maskA, maskB, maskC } = this;
    const keys = keysOf(...RETOUCH_GROUPS);
    // Everybody first, then each person who differs from that.
    const passes: { who: number; params: Params; makeup: Makeup }[] = [
      { who: -1, params: edit.params, makeup: edit.makeup },
    ];
    this.peopleOf(edit).forEach((own, who) => {
      if (!own || !(keys.some((k) => k in own.params) || Object.keys(own.makeup).length)) return;
      passes.push({ who, params: { ...edit.params, ...own.params }, makeup: { ...edit.makeup, ...own.makeup } });
    });
    const busy = passes.some((p) => RETOUCH_KEYS.some((k) => p.params[k]));
    if (!maskA || !maskB || !maskC || !this.analysis || !busy) {
      this.keys.retouch = `source|${this.healed.version}`;
      return src;
    }
    const face = this.analysis.faceWidth;
    const long = Math.max(src.w, src.h);
    const [fineSigma, midSigma, broadSigma] = [0.007 * face, 0.035 * face, 0.16 * face];
    // Blurred layers hold no fine detail, so they can be stored at a lower resolution.
    const scale = Math.min(1, 2.5 / (fineSigma * long));
    const size = (max: number) => {
      const k = Math.min(scale, max / long);
      return [Math.max(1, Math.round(src.w * k)), Math.max(1, Math.round(src.h * k))];
    };
    if (!this.skinReady) {
      const skin = { channel: CHANNEL.skin, scale: 1, bias: 0, mask: maskA };
      const fine = this.blur('fine', src, size(1e9), fineSigma, aspect, { ...skin, range: 0.12 });
      const mid = this.blur('mid', fine, size(1400), midSigma, aspect, { ...skin, range: 0.16 });
      this.blur('broad', mid, size(400), broadSigma, aspect, { ...skin, range: 0 });
      this.skinReady = true;
    }
    const out = this.target('retouched', src.w, src.h);
    const settings = passes.map((p) => [p.who, ...keys.map((k) => p.params[k]), ...Object.values(p.makeup)]);
    const key = [this.healed.version, ...settings].join();
    if (key === this.keys.retouch) return out;
    for (const { who, params, makeup } of passes) {
      const style = makeup.browStyle;
      const shapes = this.styled(src, style);
      if (style !== 'natural' && params.brows > 0 && this.bare.get(style) !== this.healed.version) {
        // Skin from close by runs in from all sides of the old eyebrow.
        const around = { mask: shapes, channel: CHANNEL.person, scale: -1, bias: 1, range: 0 };
        this.blur(`bare-${style}`, src, size(1000), 0.04 * face, aspect, around);
        this.bare.set(style, this.healed.version);
      }
      if (who >= 0) {
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      }
      this.programs.retouch.draw(out, out.w, out.h, {
        u_img: src,
        u_fine: this.targets.get('fine')!,
        u_mid: this.targets.get('mid')!,
        u_broad: this.targets.get('broad')!,
        u_maskA: maskA,
        u_maskB: maskB,
        u_maskC: maskC,
        u_shapes: shapes,
        u_bare: this.targets.get(`bare-${style}`) ?? this.blank,
        u_aspect: aspect,
        ...this.faceUniforms(who),
        u_lipStyle: LIP_STYLES.indexOf(makeup.lipStyle),
        u_browStyle: BROW_STYLES.indexOf(makeup.browStyle),
        u_lensStyle: LENS_STYLES.indexOf(makeup.lensStyle),
        u_browColor: hexToRgb(makeup.brow),
        u_eyeStep: [(0.012 * face) / aspect[0], (0.012 * face) / aspect[1]],
        ...this.percent(params, keys),
        u_lipColor: hexToRgb(makeup.lip),
        u_blushColor: hexToRgb(makeup.blush),
        u_shadowColor: hexToRgb(makeup.shadow),
        u_lensColor: hexToRgb(makeup.lens),
        u_hairTint: hexToRgb(makeup.hair),
      });
      gl.disable(gl.BLEND);
    }
    this.keys.retouch = key;
    return out;
  }

  private styled(src: Texture, style: BrowStyle): Texture {
    const old = this.shapes.get(style);
    if (old) return old;
    const { gl } = this;
    const k = Math.min(1, SHAPES_SIZE / Math.max(src.w, src.h));
    const [w, h] = [Math.max(1, Math.round(src.w * k)), Math.max(1, Math.round(src.h * k))];
    const picture = drawShapes(this.analysis!.faces, style, w, h);
    const texture = this.texture(w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    this.shapes.set(style, texture);
    return texture;
  }

  private warp(image: Texture, edit: Edit, aspect: number[]) {
    const people = this.peopleOf(edit);
    const warps = this.analysis ? buildWarps(this.analysis.faces, edit.params, people) : [];
    const mask = this.maskB ?? this.blank;
    const shape = [edit, ...people].map((p) => keysOf('shape').map((k) => p?.params[k])).join('|');
    const key = `${this.keys.retouch}|${shape}`;
    const fresh = key === this.keys.warp;
    this.keys.warp = key;
    if (!warps.length) return { image, mask, reshape: null };

    const out = this.target('warped', image.w, image.h);
    const outMask = this.target('warpedMask', mask.w, mask.h);
    const a = new Float32Array(MAX_WARPS * 4);
    const b = new Float32Array(MAX_WARPS * 2);
    warps.forEach((w, i) => {
      a.set([w.x, w.y, w.radius, w.scale], i * 4);
      b.set([w.dx, w.dy], i * 2);
    });
    const shared = { u_aspect: aspect, u_count: warps.length, u_warpA: a, u_warpB: b };
    if (!fresh) {
      this.programs.warp.draw(out, out.w, out.h, { u_img: image, ...shared });
      this.programs.warp.draw(outMask, outMask.w, outMask.h, { u_img: mask, ...shared });
    }
    return { image: out, mask: outMask, reshape: { key: shape, shared } };
  }

  /** Another sky in place of the photo's own, before anything else is done to the picture. */
  private swapSky(src: Texture, sky: Sky | undefined, aspect: number[]): Texture {
    const image = sky?.kind === 'image' ? this.skyImage : null;
    const on = !!sky && sky.kind !== 'none' && sky.amount > 0 && !!this.maskD && this.skyReach > 0 && (sky.kind !== 'image' || !!image);
    const key = on ? JSON.stringify([sky, image?.version]) : '';
    const fresh = key === this.skied.key && (!on || this.skied.heals === this.healed.done);
    if (!fresh) {
      this.skied = { key, heals: this.healed.done };
      // Everything after this stage starts from another picture now.
      this.healed.version++;
      this.skinReady = false;
    }
    if (!on || !sky) return src;
    const out = this.target('skied', src.w, src.h, this.deepSource ? 'always' : true);
    if (fresh) return out;
    const look = SKIES[sky.kind === 'image' || sky.kind === 'none' ? 'clear' : sky.kind];
    // The picture covers the sky from its top edge down, cut at the sides or the bottom to fit.
    const room = aspect[0] / Math.max(aspect[1] * this.skyReach, 0.05);
    const shape = image ? image.bitmap.width / image.bitmap.height : room;
    this.programs.sky.draw(out, src.w, src.h, {
      u_img: src,
      u_maskD: this.maskD!,
      u_skyImage: image?.texture ?? this.blank,
      u_useImage: image ? 1 : 0,
      u_fit: shape > room ? [room / shape, 1] : [1, shape / room],
      u_aspect: aspect,
      u_amount: sky.amount / 100,
      u_shift: sky.shift / 100,
      u_reach: this.skyReach,
      u_clouds: look.clouds,
      u_scale: look.scale,
      u_top: hexToRgb(look.top),
      u_horizon: hexToRgb(look.horizon),
      u_cloud: hexToRgb(look.cloud),
      u_shade: hexToRgb(look.shade),
    });
    return out;
  }

  /** The trees, sky and light of another season; people stay as they are. After the sky, so a new sky turns too. */
  private season(src: Texture, season: Season | undefined, aspect: number[]): Texture {
    const on = !!season && season.kind !== 'none' && season.amount > 0 && !!this.maskB;
    const key = on ? JSON.stringify(season) : '';
    const fresh = key === this.seasoned.key && this.seasoned.version === this.healed.version;
    if (!fresh) {
      if (key !== this.seasoned.key) {
        // Everything after this stage starts from another picture now.
        this.healed.version++;
        this.skinReady = false;
      }
      this.seasoned = { key, version: this.healed.version };
    }
    if (!on || !season) return src;
    const out = this.target('seasoned', src.w, src.h, this.deepSource ? 'always' : true);
    if (fresh) return out;
    this.programs.season.draw(out, src.w, src.h, {
      ...seasonUniforms(SEASON_CONFIGS[season.kind as keyof typeof SEASON_CONFIGS]),
      u_img: src,
      u_keep: this.keepTexture(season.keep ?? []) ?? this.blank,
      u_maskD: this.maskD ?? this.blank,
      u_aspect: aspect,
      u_kind: seasonIndex(season.kind),
      u_amount: season.amount / 100,
      u_fall: season.fall / 100,
      u_seed: season.seed,
    });
    return out;
  }

  private faceAt = (at: Point) => personIndex(this.analysis?.faces.slice(0, MAX_FACES).map(personOf) ?? [], at);

  /** An area the AI finds is there only once the photo has been analysed. */
  private ready = (r: Region) =>
    !isAuto(r.kind) ||
    (!!this.maskB && (!r.who || this.faceAt(r.who) >= 0) && (!!this.maskD || (r.kind !== 'sky' && r.kind !== 'scene')));

  /** Brings the masks of the areas up to date: two textures, with an area in each channel. */
  private drawAreas(
    regions: Region[],
    shown: string | null,
    aspect: number[],
    reshape: { key: string; shared: Record<string, UniformValue> } | null,
  ): Texture[] {
    const { gl, areas, programs } = this;
    const src = this.source!;
    const list = regions.slice(0, MAX_REGIONS);
    const used = (r: Region) => this.ready(r) && (r.id === shown || (!r.off && !isPlain(r)));
    if (!list.some(used)) return [];
    const long = Math.min(REGION_SIZE, Math.max(src.w, src.h));
    const [w, h] = aspect.map((a) => Math.max(1, Math.round(a * long)));
    const masks = [0, 1].map((i) => this.target(`areas${i}`, w, h, false));

    list.forEach((region, i) => {
      if (!used(region)) return;
      const { kind, invert, feather, a, b, angle, who, strokes } = region;
      const base = JSON.stringify([kind, invert, feather, a, b, angle, who]);
      const old = areas.slots[i];
      let add = old?.base === base ? strokesToAdd(old.strokes, strokes) : null;
      if (add && !add.length) return;
      const mask = masks[i >> 2];
      gl.colorMask(i % 4 === 0, i % 4 === 1, i % 4 === 2, i % 4 === 3);
      if (!add) {
        programs.region.draw(mask, w, h, {
          ...this.faceUniforms(who ? this.faceAt(who) : -1),
          u_maskA: this.maskA ?? this.blank,
          u_maskB: this.maskB ?? this.blank,
          u_maskC: this.maskC ?? this.blank,
          u_maskD: this.maskD ?? this.blank,
          u_aspect: aspect,
          u_a: a,
          u_b: b,
          u_angle: angle,
          u_feather: feather / 100,
          u_kind: REGION_KINDS.indexOf(kind),
          u_invert: invert,
        });
        add = strokes;
      }
      gl.enable(gl.BLEND);
      gl.enable(gl.SCISSOR_TEST);
      for (const { r, erase, points } of add) {
        const clear = erase !== invert;
        gl.blendEquation(clear ? gl.MIN : gl.MAX);
        for (const run of strokeRuns(points)) {
          const [xs, ys] = [run.map((p) => p[0]), run.map((p) => p[1])];
          const [x0, y0] = [Math.min(...xs), Math.min(...ys)].map((v) => Math.floor((v - r) * long) - 1);
          const [x1, y1] = [Math.max(...xs), Math.max(...ys)].map((v) => Math.ceil((v + r) * long) + 1);
          gl.scissor(x0, y0, x1 - x0, y1 - y0);
          const places = new Float32Array(STROKE_POINTS * 2);
          run.forEach((p, j) => places.set(p, j * 2));
          programs.stroke.draw(mask, w, h, {
            u_aspect: aspect,
            u_points: places,
            u_count: run.length,
            u_radius: r,
            u_inner: Math.max(0, Math.min(1 - feather / 100, 1 - 1.5 / (r * long))),
            u_clear: clear,
          });
        }
      }
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.BLEND);
      gl.colorMask(true, true, true, true);
      areas.slots[i] = { base, strokes };
      areas.version++;
    });
    if (!reshape) return masks;

    // Reshaping a face moves the areas on it along.
    const key = `${areas.version}|${reshape.key}`;
    const warped = [0, 1].map((i) => this.target(`areasWarped${i}`, w, h, false));
    if (areas.warped !== key) {
      masks.forEach((m, i) => programs.warp.draw(warped[i], w, h, { u_img: m, ...reshape.shared }));
      areas.warped = key;
    }
    return warped;
  }

  private grade(image: Texture, mask: Texture, edit: Edit, aspect: number[]): Texture {
    const { gl } = this;
    const { params, bg } = edit;
    const look = edit.look ?? null; // edits saved before colour cloning have none
    const long = Math.max(image.w, image.h);
    const small = (max: number) => {
      const k = Math.min(1, max / long);
      return [Math.max(1, Math.round(image.w * k)), Math.max(1, Math.round(image.h * k))];
    };

    if (this.keys.local !== this.keys.warp) {
      this.blur('local', image, small(512), 0.018, aspect);
      this.keys.local = this.keys.warp;
    }
    const hasMask = !!this.maskB;
    // Also needed when replacing the background, to clean its colour out of the edges.
    const bgSigma = bg.mode === 'blur' ? 0.002 + bg.blur * 0.0003 : 0.008;
    const bgKey = `${this.keys.warp}|${bgSigma}`;
    if (hasMask && bg.mode !== 'none' && this.keys.bg !== bgKey) {
      const away = { mask, channel: CHANNEL.person, scale: -1, bias: 1, range: 0 };
      this.blur('bgBlur', image, small(768), bgSigma, aspect, away);
      this.keys.bg = bgKey;
    }

    const table = curveTable(edit.curve);
    const bytes = new Uint8Array(256 * 4);
    table.forEach((v, i) => bytes.fill(Math.round(v * 255), i * 4, i * 4 + 4));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.curve.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);

    const hsl = hslUniform(params);
    const [localA, localB, localC] = regionUniforms(edit.regions, this.ready);
    const modes = { none: 0, blur: 1, color: 2, image: this.background ? 3 : 0, transparent: 4 };
    const picture = this.background?.texture ?? this.blank;
    const ratio = image.w / image.h / (picture.w / picture.h);
    const px = Math.max(1, long / 2560);
    const out = this.target('graded', image.w, image.h);
    this.programs.color.draw(out, out.w, out.h, {
      u_img: image,
      u_local: this.targets.get('local')!,
      u_bgBlur: this.targets.get('bgBlur') ?? this.blank,
      u_maskB: mask,
      u_bgImage: picture,
      u_curve: this.curve,
      u_sharpStep: [px / image.w, px / image.h],
      u_regional: this.areaMasks.length > 0,
      u_regionA: this.areaMasks[0] ?? this.blank,
      u_regionB: this.areaMasks[1] ?? this.blank,
      u_localA: localA,
      u_localB: localB,
      u_localC: localC,
      u_useHsl: hsl.some(Boolean),
      u_hsl: hsl,
      u_bgMode: hasMask ? modes[bg.mode] : 0,
      u_bgColor: hexToRgb(bg.color),
      u_bgCover: ratio > 1 ? [1, 1 / ratio] : [ratio, 1],
      ...this.percent(params, keysOf('light', 'color', 'effects')),
      u_look: look ? params.lookAmount / 100 : 0,
      u_lookFrom: look?.from ?? [0, 0, 0],
      u_lookScale: look?.scale ?? [1, 1, 1],
      u_lookTo: look?.to ?? [0, 0, 0],
      u_shadowHue: params.shadowHue / 360,
      u_highHue: params.highHue / 360,
    });
    return out;
  }

  // -------------------------------------------------------------- helpers

  private percent(params: Params, keys: ParamKey[]) {
    return Object.fromEntries(keys.map((k) => [`u_${k}`, params[k] / 100]));
  }

  private blur(
    name: string,
    input: Texture,
    [w, h]: number[],
    sigma: number,
    aspect: number[],
    follow?: { mask: Texture; channel: number[]; scale: number; bias: number; range: number },
  ): Target {
    const step = (3 * sigma) / 16;
    const uniforms = {
      u_mask: follow?.mask ?? this.blank,
      u_channel: follow?.channel ?? CHANNEL.none,
      u_maskScale: follow?.scale ?? 0,
      u_maskBias: follow?.bias ?? 1,
      u_range: follow?.range ?? 0,
    };
    const half = this.target(`${name}-h`, w, h);
    const out = this.target(name, w, h);
    const { blur } = this.programs;
    blur.draw(half, w, h, { ...uniforms, u_img: input, u_step: [step / aspect[0], 0] });
    blur.draw(out, w, h, { ...uniforms, u_img: half, u_step: [0, step / aspect[1]] });
    return out;
  }

  private texture(w: number, h: number): Texture {
    const { gl } = this;
    const tex = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) {
      gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    }
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) {
      gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    }
    return { tex, w, h };
  }

  private dataTexture(w: number, h: number, data: Uint8Array): Texture {
    const { gl } = this;
    const texture = this.texture(w, h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return texture;
  }

  private target(name: string, w: number, h: number, float: boolean | 'always' = true): Target {
    const { gl } = this;
    const half =
      !!float && this.halfFloat && (float === 'always' || w * h <= HALF_FLOAT_MAX_PIXELS);
    const old = this.targets.get(name);
    if (old && old.w === w && old.h === h && old.half === half) return old;
    if (old) {
      gl.deleteTexture(old.tex);
      gl.deleteFramebuffer(old.fbo);
    }
    const texture = this.texture(w, h);
    gl.texStorage2D(gl.TEXTURE_2D, 1, half ? gl.RGBA16F : gl.RGBA8, w, h);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.tex, 0);
    const target = { ...texture, fbo, half };
    this.targets.set(name, target);
    return target;
  }
}
