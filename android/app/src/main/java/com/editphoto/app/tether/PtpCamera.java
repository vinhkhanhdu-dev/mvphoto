package com.editphoto.app.tether;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * A camera that speaks PTP. The standard covers fetching photos; seeing through the lens and
 * pressing the shutter go by each maker's own commands, kept apart here in one {@link Maker} each.
 * The command numbers follow the protocol notes of the gPhoto project.
 */
final class PtpCamera implements Remote {
    private static final int BUSY = 0x2019, NOT_SUPPORTED = 0x2005, OBJECT_ADDED = 0x4002;
    private static final int FOLDER = 0x3001;
    private static final int PIECE = 1 << 20;
    private static final Set<String> PHOTOS = new HashSet<>(Arrays.asList(
            "jpg", "jpeg", "heic", "heif", "hif", "cr2", "cr3", "crw", "nef", "nrw", "arw", "sr2", "srf", "raf",
            "orf", "rw2", "pef", "dng", "tif", "tiff"));

    private final PtpLink link;
    private final File folder;
    private final String name;
    private final Set<Integer> operations = new HashSet<>();
    private final Set<Integer> fetched = new HashSet<>();
    private final Maker maker;
    private int count;

    PtpCamera(PtpLink link, File folder) throws IOException {
        this.link = link;
        this.folder = folder;
        link.openSession();
        PtpLink.Reply info = link.run(0x1001);
        if (!info.ok() || info.data.length < 12) throw new IOException("GetDeviceInfo: " + Integer.toHexString(info.code));
        ByteBuffer b = PtpLink.little(info.data);
        b.position(8);
        text(b);
        b.getShort();
        for (int op : codes(b)) operations.add(op);
        for (int i = 0; i < 4; i++) codes(b); // events, settings, formats
        String make = text(b).trim();
        String model = text(b).trim();
        String brand = make.toLowerCase(Locale.ROOT);
        String first = make.split("[ ,]")[0];
        name = model.toLowerCase(Locale.ROOT).startsWith(first.toLowerCase(Locale.ROOT)) ? model : first + " " + model;

        if (brand.contains("canon") && (can(0x9128) || can(0x910F))) maker = new Canon(model);
        else if (brand.contains("nikon")) maker = new Nikon();
        else if (brand.contains("sony") && can(0x9201)) maker = new Sony();
        else if (brand.contains("fuji") && can(0x100E)) maker = new Fuji();
        else if (can(0x100E)) maker = new Maker();
        else throw new Refusal(name + " không cho điều khiển chụp. Hãy kiểm tra chế độ USB hoặc Wi-Fi trên máy.");
        maker.start();
    }

    private boolean can(int operation) {
        return operations.contains(operation);
    }

    @Override
    public String name() {
        return name;
    }

    @Override
    public boolean hasView() {
        return maker.view();
    }

    @Override
    public byte[] frame() throws IOException {
        return maker.view() ? maker.frame() : null;
    }

    @Override
    public void shoot() throws IOException {
        maker.shoot();
    }

    @Override
    public List<Shot> collect() throws IOException {
        List<Shot> shots = new ArrayList<>();
        maker.collect(shots);
        return shots;
    }

    @Override
    public void close() {
        try {
            maker.stop();
            link.run(0x1003);
        } catch (IOException ignored) {
            // it was unplugged
        } finally {
            link.close();
        }
    }

    // ---------------------------------------------------------------- shared by all makers

    private static String text(ByteBuffer b) {
        int length = b.hasRemaining() ? b.get() & 0xFF : 0;
        StringBuilder s = new StringBuilder();
        for (int i = 0; i < length && b.remaining() >= 2; i++) {
            char c = b.getChar();
            if (c != 0) s.append(c);
        }
        return s.toString();
    }

    private static int[] codes(ByteBuffer b) {
        int n = b.remaining() >= 4 ? Math.min(b.getInt(), b.remaining() / 2) : 0;
        int[] list = new int[Math.max(0, n)];
        for (int i = 0; i < list.length; i++) list[i] = b.getShort() & 0xFFFF;
        return list;
    }

    private static byte[] u16(int value) {
        return PtpLink.little(2).putShort((short) value).array();
    }

    private static void pause(int ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** The JPEG inside an answer that has the maker's own notes in front of it. */
    static byte[] jpeg(byte[] data, int from) {
        for (int i = from; i + 2 < data.length; i++) {
            if ((data[i] & 0xFF) == 0xFF && (data[i + 1] & 0xFF) == 0xD8 && (data[i + 2] & 0xFF) == 0xFF)
                return i == 0 ? data : Arrays.copyOfRange(data, i, data.length);
        }
        return null;
    }

    private boolean hasCard(int operation) throws IOException {
        PtpLink.Reply stores = link.run(operation);
        if (!stores.ok() || stores.data.length < 4) return true; // it does not say; leave it as it is
        ByteBuffer b = PtpLink.little(stores.data);
        for (int n = b.getInt(); n > 0 && b.remaining() >= 4; n--) if ((b.getInt() & 0xFFFF) != 0) return true;
        return false;
    }

    /** The name a photo goes by on the camera, or null if this is no photo. */
    private String photoName(int handle) throws IOException {
        PtpLink.Reply info = link.run(0x1008, handle);
        return info.ok() ? photoName(info.data) : null;
    }

    private String photoName(byte[] info) {
        if (info.length < 53) return null;
        ByteBuffer b = PtpLink.little(info);
        int format = b.getShort(4) & 0xFFFF;
        if (format == FOLDER) return null;
        b.position(52);
        return named(text(b), format);
    }

    private String named(String given, int format) {
        String clean = given.replaceAll("[^\\w.\\- ]", "_");
        int dot = clean.lastIndexOf('.');
        if (dot > 0) return PHOTOS.contains(clean.substring(dot + 1).toLowerCase(Locale.ROOT)) ? clean : null;
        String kind;
        if (format == 0xB108) kind = ".cr3";
        else if (format == 0xB101) kind = maker instanceof Sony ? ".arw" : ".cr2";
        else if (format == 0xB103) kind = ".cr2";
        else kind = ".jpg";
        return (clean.isEmpty() ? String.format(Locale.ROOT, "Anh_%04d", ++count) : clean) + kind;
    }

    private interface Source {
        /** Writes the photo; false if the camera would not give it. */
        boolean into(OutputStream out) throws IOException;
    }

    private void save(List<Shot> shots, String name, Source source) throws IOException {
        File file = File.createTempFile("shot", ".tmp", folder);
        boolean whole = false;
        try (OutputStream out = new BufferedOutputStream(new FileOutputStream(file), 1 << 16)) {
            whole = source.into(out);
        } finally {
            if (!whole) file.delete();
        }
        if (whole && file.length() > 0) shots.add(new Shot(file, name));
    }

    /** Fetches a photo that the camera keeps on its card. */
    private void fetch(List<Shot> shots, int handle) throws IOException {
        if (fetched.contains(handle)) return;
        String name = photoName(handle);
        for (int tries = 0; name != null && tries < 20; tries++) {
            int[] code = {0};
            save(shots, name, (out) -> (code[0] = link.fetch(0x1009, out, handle).code) == PtpLink.OK);
            if (code[0] != BUSY) break;
            pause(200); // still writing to the card
        }
        fetched.add(handle);
    }

    /** What every camera that follows the standard can do. */
    private class Maker {
        void start() throws IOException {}

        void stop() throws IOException {}

        boolean view() {
            return false;
        }

        byte[] frame() throws IOException {
            return null;
        }

        void shoot() throws IOException {
            check(link.run(0x100E, 0, 0).code);
        }

        void collect(List<Shot> shots) throws IOException {
            for (int[] e; (e = link.event()) != null; ) if (e[0] == OBJECT_ADDED) fetch(shots, e[1]);
        }

        final void check(int code) throws Refusal {
            if (code == PtpLink.OK) return;
            if (code == BUSY) throw new Refusal("Máy ảnh đang bận. Chờ một chút rồi chụp lại.");
            if (code == 0xA002) throw new Refusal("Máy ảnh chưa lấy được nét.");
            if (code == 0x200C || code == 0x200E || code == 0xA021) throw new Refusal("Thẻ nhớ đầy hoặc không ghi được.");
            throw new Refusal("Máy ảnh không chụp được (mã " + Integer.toHexString(code) + ").");
        }
    }

    // ---------------------------------------------------------------- Canon EOS

    private final class Canon extends Maker {
        private static final int OUTPUT = 0xD1B0, VIEW = 0xD1B1, TARGET = 0xD11C, FREE = 0xD11B;
        private static final int TO_PHONE = 4;

        /** The EOS M line and PowerShots go about a few things differently. */
        private final boolean compact;
        private final Map<Integer, Integer> values = new HashMap<>();
        /** Photos to fetch: their number, whether they exist only in the camera's memory, their size. */
        private final ArrayDeque<int[]> added = new ArrayDeque<>();
        private final Map<Integer, String> names = new HashMap<>();
        private boolean viewing;
        private int outputBefore;
        private long awake = System.nanoTime();

        Canon(String model) {
            boolean likeEos = model.contains("EOS M6 Mark II") || model.contains("M50m2");
            compact = !likeEos && (model.contains("PowerShot") || model.matches(".*EOS M\\d.*"));
        }

        @Override
        void start() throws IOException {
            if (!link.run(0x9114, compact ? 0x15 : 1).ok() && compact) link.run(0x9114, 0x11);
            link.run(0x9115, 1);
            for (int i = 0; i < 10 && !values.containsKey(OUTPUT); i++) {
                changes();
                pause(50);
            }
            // Photos stay on the camera's card as usual. Without a card they can only come here.
            if (!hasCard(0x9101)) set(TARGET, TO_PHONE);
            if (values.getOrDefault(TARGET, 0) == TO_PHONE) makeRoom();
            if (compact) {
                link.run(0x9115, 2);
                set(OUTPUT, 8);
                pause(1000);
            }
            changes();
            added.clear(); // the photos that were there already
        }

        @Override
        void stop() throws IOException {
            if (can(0x9160)) link.run(0x9160);
            if (compact) set(OUTPUT, 0);
            else if (viewing) set(OUTPUT, outputBefore);
            link.run(0x9115, 0);
            link.run(0x9114, 0);
        }

        private void makeRoom() throws IOException {
            link.run(0x911A, 0x0FFFFFFF, 0x1000, 1);
        }

        private int set(int property, int value) throws IOException {
            int code = link.send(0x9110, PtpLink.little(12).putInt(12).putInt(property).putInt(value).array()).code;
            if (code == PtpLink.OK) values.put(property, value);
            return code;
        }

        /** Reads what has changed: settings, and photos that were added. */
        private void changes() throws IOException {
            for (int round = 0; round < 20; round++) {
                PtpLink.Reply reply = link.run(0x9116);
                if (!reply.ok() || reply.data.length < 16) return;
                ByteBuffer b = PtpLink.little(reply.data);
                for (int at = 0; at + 8 <= b.limit(); ) {
                    int size = b.getInt(at), code = b.getInt(at + 4);
                    if (size < 8 || size > b.limit() - at || code == 0) break;
                    change(b, at, size, code);
                    at += size;
                }
            }
        }

        private void change(ByteBuffer b, int at, int size, int code) {
            if (code == 0xC189 && size >= 16) {
                values.put(b.getInt(at + 8), b.getInt(at + 12));
            } else if ((code == 0xC181 || code == 0xC1A7 || code == 0xC1B6) && size >= 0x20) {
                if ((b.getShort(at + 0x10) & 0xFFFF) != FOLDER) added.add(new int[] {b.getInt(at + 8), 0, 0});
            } else if ((code == 0xC186 || code == 0xC1A9 || code == 0xC1B8) && size >= 0x18) {
                StringBuilder given = new StringBuilder();
                // The newest bodies leave the name out.
                if (code != 0xC1B8)
                    for (int i = at + 0x1C; i < at + size && b.get(i) > 0; i++) given.append((char) b.get(i));
                String clean = named(given.toString(), b.getShort(at + 0x0C) & 0xFFFF);
                if (clean == null) return;
                names.put(b.getInt(at + 8), clean);
                added.add(new int[] {b.getInt(at + 8), 1, b.getInt(at + 0x14)});
            }
        }

        @Override
        boolean view() {
            return can(0x9153);
        }

        @Override
        byte[] frame() throws IOException {
            if (!viewing) {
                if (values.getOrDefault(VIEW, 0) != 1) set(VIEW, 1);
                outputBefore = values.getOrDefault(OUTPUT, 0);
                if ((outputBefore & ~1) == 0 && set(OUTPUT, 2) == BUSY) return null;
                viewing = true;
            }
            if (can(0x911D) && System.nanoTime() - awake > 30_000_000_000L) {
                link.run(0x911D); // or it switches itself off
                awake = System.nanoTime();
            }
            PtpLink.Reply reply = link.run(0x9153, 0x00200000, 0, 0);
            if (!reply.ok()) return null; // the mirror is on its way up, or it is taking a photo
            ByteBuffer b = PtpLink.little(reply.data);
            for (int at = 0; at + 8 <= b.limit(); ) {
                int size = b.getInt(at), type = b.getInt(at + 4);
                if (size < 8 || size > b.limit() - at) break;
                if (type == 1 || type == 9 || type == 11) return jpeg(Arrays.copyOfRange(reply.data, at + 8, at + size), 0);
                at += size;
            }
            return null;
        }

        @Override
        void shoot() throws IOException {
            changes();
            if (values.getOrDefault(TARGET, 0) == TO_PHONE && values.getOrDefault(FREE, 0) < 100) makeRoom();
            if (!can(0x9128)) {
                PtpLink.Reply reply = link.run(0x910F);
                check(reply.code);
                int result = reply.param(0);
                if (result == 1) throw new Refusal("Máy ảnh chưa lấy được nét.");
                if (result == 7) throw new Refusal("Thẻ nhớ đầy hoặc không ghi được.");
                if (result != 0) throw new Refusal("Máy ảnh không chụp được (mã " + Integer.toHexString(result) + ").");
                return;
            }
            if (compact) {
                int code = link.run(0x9128, 3, 0).code;
                for (int i = 0; i < 10; i++) {
                    changes();
                    pause(100);
                }
                link.run(0x9129, 3);
                check(code);
                return;
            }
            // Half way down, which waits for the focus, then all the way, then let go again.
            int code = link.run(0x9128, 1, 0).code;
            if (code == PtpLink.OK) {
                changes();
                code = link.run(0x9128, 2, 0).code;
                if (code == PtpLink.OK) link.run(0x9129, 2);
            }
            changes();
            link.run(0x9129, 1);
            check(code);
        }

        @Override
        void collect(List<Shot> shots) throws IOException {
            changes();
            for (int[] object; (object = added.poll()) != null; ) {
                int handle = object[0];
                if (object[1] == 1) {
                    save(shots, names.remove(handle), pieces(handle, object[2]));
                    link.run(0x9117, handle); // now it may forget the photo
                } else if (fetched.add(handle)) {
                    byte[] info = link.run(0x1008, handle).data;
                    String name = photoName(info);
                    if (name != null) save(shots, name, pieces(handle, PtpLink.little(info).getInt(8)));
                }
            }
        }

        /** Newer bodies fail when asked for a whole photo at once. */
        private Source pieces(int handle, int size) {
            int operation = can(0x101B) ? 0x101B : 0x9107;
            return (out) -> {
                int busy = 0;
                for (long done = 0, all = size & 0xFFFFFFFFL; done < all; ) {
                    Counter counted = new Counter(out);
                    int code = link.fetch(operation, counted, handle, (int) done, (int) Math.min(PIECE, all - done)).code;
                    if (code == BUSY && counted.n == 0 && busy++ < 50) {
                        pause(100);
                        continue;
                    }
                    if (code != PtpLink.OK || counted.n == 0) return false;
                    done += counted.n;
                }
                return true;
            };
        }
    }

    private static final class Counter extends OutputStream {
        private final OutputStream to;
        int n;

        Counter(OutputStream to) {
            this.to = to;
        }

        @Override
        public void write(int b) throws IOException {
            to.write(b);
            n++;
        }

        @Override
        public void write(byte[] b, int from, int length) throws IOException {
            to.write(b, from, length);
            n += length;
        }
    }

    // ---------------------------------------------------------------- Nikon

    private final class Nikon extends Maker {
        private static final int IN_MEMORY = 0xFFFF0001;
        private boolean toPhone;
        private boolean viewing;
        private boolean canView = true;
        private int viewCommand = 0x9203;
        private long nextTry = System.nanoTime();

        @Override
        void start() throws IOException {
            link.run(0x90C2, 1); // the phone is in charge now; bodies without this say so, no harm done
            toPhone = !hasCard(0x1004);
            link.send(0x1016, new byte[] {(byte) (toPhone ? 1 : 0)}, 0xD10B);
            events();
        }

        @Override
        void stop() throws IOException {
            if (viewing) link.run(0x9202);
            link.run(0x90C2, 0);
        }

        /** Waits for the last command to be carried out, and returns how it went. */
        private int ready(int ms) throws IOException {
            long end = System.nanoTime() + ms * 1_000_000L;
            int code;
            while ((code = link.run(0x90C8).code) == BUSY && System.nanoTime() < end) pause(20);
            return code;
        }

        @Override
        boolean view() {
            return canView;
        }

        @Override
        byte[] frame() throws IOException {
            if (!viewing) {
                if (System.nanoTime() < nextTry) return null;
                int code = link.run(0x9201).code;
                if (code == NOT_SUPPORTED) canView = false;
                else if (code == PtpLink.OK || code == BUSY) code = ready(2000);
                viewing = code == PtpLink.OK;
                nextTry = System.nanoTime() + 1_500_000_000L; // refused, perhaps because it is still writing
                if (!viewing) return null;
            }
            PtpLink.Reply reply = link.run(viewCommand);
            if (reply.code == NOT_SUPPORTED) {
                if (viewCommand == 0x9428) canView = false;
                viewCommand = 0x9428;
            } else if (reply.code == 0xA00B) viewing = false; // it ended by itself
            return reply.ok() ? jpeg(reply.data, 0) : null;
        }

        @Override
        void shoot() throws IOException {
            if (viewing) {
                // Without a focus motor, or on manual, this is refused; the photo is taken all the same.
                link.run(0x90C1);
                ready(5000);
            }
            int focus = viewing ? -1 : -2, code = 0;
            for (int tries = 0; tries < 100; tries++) {
                code = link.run(0x9207, focus, toPhone ? 1 : 0).code;
                if (code == 0x2006) code = link.run(0x9207, -1).code;
                if (code == NOT_SUPPORTED) code = link.run(0x100E, 0, 0).code;
                if (code == 0xA004) focus = -2;
                else if (code != BUSY) break;
                pause(20);
            }
            check(code);
        }

        @Override
        void collect(List<Shot> shots) throws IOException {
            for (int[] e : events()) {
                if (e[0] == OBJECT_ADDED) fetch(shots, e[1]);
                else if (e[0] == 0xC101) {
                    int handle = e[1] == 0 ? IN_MEMORY : e[1];
                    String name = photoName(handle);
                    if (name == null) continue;
                    save(shots, name, (out) -> link.fetch(0x1009, out, handle).ok());
                    if (!link.run(0x100B, handle, 0).ok()) link.run(0x90C3, handle);
                }
            }
        }

        private List<int[]> events() throws IOException {
            List<int[]> list = new ArrayList<>();
            PtpLink.Reply reply = link.run(0x90C7);
            boolean longer = reply.code == NOT_SUPPORTED;
            if (longer) reply = link.run(0x941C);
            ByteBuffer b = PtpLink.little(reply.data);
            if (reply.ok() && b.limit() >= 2) {
                int n = b.getShort() & 0xFFFF;
                if (longer && b.limit() >= 4) b.getShort();
                while (n-- > 0 && b.remaining() >= (longer ? 4 : 6)) {
                    int code = b.getShort() & 0xFFFF;
                    int values = longer ? b.getShort() & 0xFFFF : 1;
                    if (b.remaining() < values * 4) break;
                    int first = values > 0 ? b.getInt() : 0;
                    for (int i = 1; i < values; i++) b.getInt();
                    list.add(new int[] {code, first});
                }
            }
            for (int[] e; (e = link.event()) != null; ) if (!reply.ok()) list.add(e);
            return list;
        }
    }

    // ---------------------------------------------------------------- Sony Alpha

    private final class Sony extends Maker {
        private static final int PHOTO = 0xFFFFC001, VIEW = 0xFFFFC002;
        private static final int HALF = 0xD2C1, FULL = 0xD2C2, FOCUS = 0xD213, WAITING = 0xD215;
        private long opened, looked;

        @Override
        void start() throws IOException {
            link.run(0x9201, 1, 0, 0);
            link.run(0x9201, 2, 0, 0);
            for (int i = 0; i < 20 && link.run(0x9202, 0x12C, 1).data.length < 2; i++) pause(50);
            link.run(0x9201, 3, 0, 0);
            opened = looked = System.nanoTime();
            link.send(0x9205, new byte[] {1}, 0xD25A); // settings come from here
            link.send(0x9205, u16(0x11), 0xD222); // photos go to the card and to the phone
        }

        private void press(int button, boolean down) throws IOException {
            check(link.send(0x9207, u16(down ? 2 : 1), button).code);
        }

        @Override
        boolean view() {
            return true;
        }

        @Override
        byte[] frame() throws IOException {
            PtpLink.Reply reply = link.run(0x1009, VIEW);
            if (!reply.ok() || reply.data.length < 8) return null;
            int at = PtpLink.little(reply.data).getInt(0);
            return jpeg(reply.data, at > 0 && at < reply.data.length ? at : 0);
        }

        @Override
        void shoot() throws IOException {
            // Newer bodies ignore the shutter in the first three seconds.
            long early = 3000 - (System.nanoTime() - opened) / 1_000_000;
            if (early > 0) pause((int) early);
            press(HALF, true);
            try {
                press(FULL, true);
                // Held until it has focused, as a finger would.
                for (int i = 0; i < 20; i++) {
                    long focus = properties().getOrDefault(FOCUS, 0L);
                    if (focus == 2 || focus == 3) break;
                    pause(50);
                }
                press(FULL, false);
            } finally {
                press(HALF, false);
            }
        }

        @Override
        void collect(List<Shot> shots) throws IOException {
            boolean told = false;
            for (int[] e; (e = link.event()) != null; ) told |= e[0] == 0xC201;
            if (!told && System.nanoTime() - looked < 400_000_000L) return;
            looked = System.nanoTime();
            // Fetching too early crashes the camera: the top bit says that a photo is complete.
            for (int i = 0; i < 50; i++) {
                Long waiting = properties().get(WAITING);
                if (waiting == null ? !told : (waiting & 0x8000) == 0) return;
                told = false;
                String name = photoName(PHOTO);
                int[] code = {0};
                List<Shot> one = new ArrayList<>();
                // Reading it is also what clears it, so a film has to be read as well, then dropped.
                save(one, name, (out) -> (code[0] = link.fetch(0x1009, out, PHOTO).code) == PtpLink.OK);
                if (name != null) shots.addAll(one);
                else for (Shot s : one) s.file.delete();
                if (code[0] != PtpLink.OK) return;
            }
        }

        private Map<Integer, Long> properties() throws IOException {
            return sonyProperties(link.run(0x9209).data);
        }
    }

    /** The current value of each of a Sony camera's settings that is a number. */
    static Map<Integer, Long> sonyProperties(byte[] data) {
        Map<Integer, Long> values = new HashMap<>();
        ByteBuffer b = PtpLink.little(data);
        if (b.limit() < 8) return values;
        b.position(8);
        try {
            while (b.remaining() >= 6) {
                int code = b.getShort() & 0xFFFF, type = b.getShort() & 0xFFFF;
                b.getShort();
                value(b, type);
                Long now = value(b, type);
                if (now != null) values.put(code, now);
                int form = b.get();
                if (form == 1) for (int i = 0; i < 3; i++) value(b, type);
                if (form == 2) {
                    for (int n = b.getShort() & 0xFFFF; n > 0; n--) value(b, type);
                    // Bodies since 2024 add a second list. No setting has a number as low as a list is long.
                    if (b.remaining() >= 2 && (b.getShort(b.position()) & 0xFFFF) < 0x200)
                        for (int n = b.getShort() & 0xFFFF; n > 0; n--) value(b, type);
                }
            }
        } catch (RuntimeException e) {
            // Cut short, or a kind of value not known here: what was read so far still counts.
        }
        return values;
    }

    private static Long value(ByteBuffer b, int type) {
        if (type == 0xFFFF) {
            text(b);
            return null;
        }
        if ((type & 0x4000) != 0) {
            for (int n = b.getInt(); n > 0; n--) value(b, type & ~0x4000);
            return null;
        }
        switch (type) {
            case 1: case 2: return b.get() & 0xFFL;
            case 3: case 4: return b.getShort() & 0xFFFFL;
            case 5: case 6: return b.getInt() & 0xFFFFFFFFL;
            case 7: case 8: return b.getLong();
            case 9: case 10: b.getLong(); return b.getLong();
            default: throw new IllegalArgumentException();
        }
    }

    // ---------------------------------------------------------------- Fujifilm

    private final class Fuji extends Maker {
        private static final int VIEW = 0x80000001;
        private final Set<Integer> before = new HashSet<>();
        private boolean viewing;
        private int viewId;
        private long expectUntil = System.nanoTime(), looked = expectUntil, nextTry = expectUntil;

        @Override
        void start() throws IOException {
            link.send(0x1016, u16(1), 0xD38C); // controlled from a computer
            link.send(0x1016, u16(2), 0xD207); // over USB
            before.addAll(handles());
        }

        @Override
        void stop() throws IOException {
            endView();
            link.send(0x1016, u16(1), 0xD207);
        }

        private void endView() throws IOException {
            if (viewing) link.run(0x1018, viewId);
            viewing = false;
        }

        private List<Integer> handles() throws IOException {
            List<Integer> list = new ArrayList<>();
            ByteBuffer b = PtpLink.little(link.run(0x1007, -1, 0, 0).data);
            if (b.limit() >= 4) for (int n = b.getInt(); n > 0 && b.remaining() >= 4; n--) list.add(b.getInt());
            return list;
        }

        private int property(int code) throws IOException {
            PtpLink.Reply reply = link.run(0x1015, code);
            return reply.ok() && reply.data.length >= 2 ? PtpLink.little(reply.data).getShort() & 0xFFFF : 0;
        }

        private int press(int step) throws IOException {
            link.send(0x1016, u16(step), 0xD208);
            return link.run(0x100E, 0, 0).code;
        }

        @Override
        boolean view() {
            return can(0x101C);
        }

        @Override
        byte[] frame() throws IOException {
            if (!viewing) {
                if (System.nanoTime() < nextTry) return null;
                nextTry = System.nanoTime() + 1_000_000_000L;
                if (!link.run(0x101C, 0, 0).ok()) return null;
                viewId = link.lastTransaction();
                viewing = true;
            }
            if (!link.run(0x1008, VIEW).ok()) return null;
            PtpLink.Reply reply = link.run(0x1009, VIEW);
            link.run(0x100B, VIEW, 0);
            return reply.ok() ? jpeg(reply.data, 0) : null;
        }

        @Override
        void shoot() throws IOException {
            endView();
            check(press(0x0200)); // focus
            int focus = 1;
            for (int i = 0; i < 100 && (focus = property(0xD209)) == 1; i++) pause(50);
            if (focus == 3) {
                press(0x0004);
                throw new Refusal("Máy ảnh chưa lấy được nét.");
            }
            check(press(0x0304));
            expectUntil = System.nanoTime() + 70_000_000_000L;
        }

        @Override
        void collect(List<Shot> shots) throws IOException {
            for (int[] e; (e = link.event()) != null; )
                if ((e[0] == OBJECT_ADDED || e[0] == 0xC004) && e[1] != VIEW) fetch(shots, e[1]);
            long now = System.nanoTime();
            if (now > expectUntil || now - looked < 500_000_000L) return;
            // Some bodies announce only the first photo, so after a shot it is looked for as well.
            looked = now;
            for (int handle : handles()) if (handle != VIEW && before.add(handle)) fetch(shots, handle);
        }
    }
}
