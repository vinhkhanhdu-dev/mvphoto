import { Check, ChevronDown, ChevronUp, CopyCheck, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { isEdited } from '../engine/edit';
import { forget, refreshThumbs } from '../media';
import { useStore, type Photo } from '../store';
import { useMobile } from '../useMobile';

export const Filmstrip = memo(function Filmstrip() {
  const photos = useStore((s) => s.photos);
  const currentId = useStore((s) => s.currentId);
  const selected = useStore((s) => s.selected);
  const { selectAll, syncToSelected, set } = useStore.getState();

  const mobile = useMobile();
  // Folded away on a phone until asked for, open on a wide screen; either way as it was left.
  const key = mobile ? 'editphoto.strip.phone' : 'editphoto.strip';
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const open = chosen[key] ?? (localStorage.getItem(key) ?? (mobile ? '0' : '1')) === '1';
  const fold = (next: boolean) => {
    localStorage.setItem(key, next ? '1' : '0');
    setChosen((c) => ({ ...c, [key]: next }));
  };

  const others = selected.filter((id) => id !== currentId).length;
  const allSelected = selected.length === photos.length;
  const sync = () => {
    const ids = syncToSelected();
    set({ notice: `Đã áp dụng chỉnh sửa cho ${ids.length} ảnh. Khung cắt và vết đã xóa bằng cọ của từng ảnh được giữ nguyên.` });
    void refreshThumbs(ids);
  };

  if (!open) {
    const at = photos.findIndex((p) => p.id === currentId);
    if (photos.length < 2) return null;
    return (
      <button className="strip-pill" aria-expanded={false} aria-label={`Mở dải ảnh, đang ở ảnh ${at + 1} trên ${photos.length}`} title="Mở dải ảnh" onClick={() => fold(true)}>
        <img src={photos[at]?.thumb} alt="" />
        {at + 1}/{photos.length}
        <ChevronUp size={15} aria-hidden />
      </button>
    );
  }

  return (
    <footer className="strip" data-single={photos.length === 1 || undefined}>
      <div className="strip-bar">
        <span>
          {mobile && selected.length ? `Chọn ${selected.length}/${photos.length}` : `${photos.length} ảnh${selected.length ? `, đã chọn ${selected.length}` : ''}`}
        </span>
        <button className="link" onClick={() => selectAll(!allSelected)}>
          {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
        </button>
        <button className="icon strip-fold" aria-expanded aria-label="Thu gọn dải ảnh" title="Thu gọn dải ảnh" onClick={() => fold(false)}>
          <ChevronDown size={17} />
        </button>
        <button disabled={!others} onClick={sync} title="Chép mọi chỉnh sửa của ảnh đang mở, trừ khung cắt, vết xóa bằng cọ, vùng vẽ tay và mức riêng từng người">
          <CopyCheck size={15} aria-hidden />
          {others ? (mobile ? `Áp dụng cho ${others} ảnh` : `Áp dụng cho ${others} ảnh đã chọn`) : 'Chọn ảnh để áp dụng hàng loạt'}
        </button>
      </div>
      <ul>
        {photos.map((p) => (
          <Frame key={p.id} photo={p} isCurrent={p.id === currentId} isSelected={selected.includes(p.id)} />
        ))}
      </ul>
    </footer>
  );
});

/** One photo of the strip; only drawn again when something about that photo changed. */
const Frame = memo(function Frame(props: { photo: Photo; isCurrent: boolean; isSelected: boolean }) {
  const { photo: p, isCurrent, isSelected } = props;
  const { open, toggleSelected, selectRange, removePhoto } = useStore.getState();
  const item = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (isCurrent) item.current!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [isCurrent]);
  return (
    <li
      ref={item}
      data-current={isCurrent || undefined}
      data-selected={isSelected || undefined}
    >
      <button
        className="thumb"
        aria-label={`Mở ${p.name}`}
        aria-current={isCurrent}
        title={p.name}
        onClick={(e) => {
          if (e.shiftKey) selectRange(p.id);
          else if (e.ctrlKey || e.metaKey) toggleSelected(p.id);
          else open(p.id);
        }}
      >
        <img src={p.thumb} alt="" />
      </button>
      <button
        className="thumb-check"
        role="checkbox"
        aria-checked={isSelected}
        aria-label={`Chọn ${p.name}`}
        onClick={() => toggleSelected(p.id)}
      >
        {isSelected && <Check size={12} strokeWidth={3} />}
      </button>
      <button
        className="thumb-remove"
        aria-label={`Gỡ ${p.name} khỏi danh sách`}
        title="Gỡ khỏi danh sách (file gốc không bị xóa)"
        onClick={() => {
          removePhoto(p.id);
          forget(p.id);
        }}
      >
        <X size={12} />
      </button>
      {isEdited(p.edit) && <span className="thumb-edited" title="Đã chỉnh sửa" />}
    </li>
  );
});
