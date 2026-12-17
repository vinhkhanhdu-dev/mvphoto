package com.editphoto.app.tether;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Plays a camera of one of four makers, over the network or over a pretend USB cable. */
final class FakeCamera {
    static final int OK = 0x2001;
    static final byte[] VIEW = picture(3000, 1), PHOTO = picture(3_500_000, 2);

    final String make, model;
    final int[] operations;
    final List<Integer> log = new ArrayList<>();
    final Map<Integer, Integer> set = new HashMap<>();
    final ArrayDeque<int[]> events = new ArrayDeque<>();
    boolean card = true;
    private boolean canonAdded, sonyHalf, sonyFull, sonyWaiting, fujiView, fujiPhoto, nikonView, pressed;
    private int nikonBusy;
    int[] answer = {};
    byte[] data;

    FakeCamera(String make, String model, int... operations) {
        this.make = make;
        this.model = model;
        this.operations = operations;
    }

    static byte[] picture(int size, int seed) {
        byte[] b = new byte[size];
        new java.util.Random(seed).nextBytes(b);
        b[0] = (byte) 0xFF;
        b[1] = (byte) 0xD8;
        b[2] = (byte) 0xFF;
        return b;
    }

    static ByteBuffer le(int size) {
        return PtpLink.little(size);
    }

    static byte[] join(byte[]... parts) {
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        for (byte[] p : parts) o.write(p, 0, p.length);
        return o.toByteArray();
    }

    static byte[] text(String s) {
        return join(new byte[] {(byte) (s.length() + 1)}, (s + "\0").getBytes(StandardCharsets.UTF_16LE));
    }

    byte[] info() {
        ByteBuffer ops = le(4 + operations.length * 2).putInt(operations.length);
        for (int o : operations) ops.putShort((short) o);
        return join(le(8).putShort((short) 100).putInt(6).putShort((short) 100).array(), text("ext: 1.0"), new byte[2], ops.array(),
                new byte[16], text(make), text(model), text("1.0"), text("123"));
    }

    static byte[] object(int format, int size, String name) {
        ByteBuffer b = le(52).putInt(0x00010001).putShort((short) format).putShort((short) 0).putInt(size);
        return join(b.array(), text(name), new byte[3]);
    }

    static byte[] prop(int code, int type, int now, byte[] form) {
        int n = type == 2 ? 1 : 2;
        ByteBuffer b = le(6 + 2 * n).putShort((short) code).putShort((short) type).put((byte) 1).put((byte) 1);
        for (int i = 0; i < 2; i++) if (n == 1) b.put((byte) now); else b.putShort((short) now);
        return join(b.array(), form);
    }

    /** Carries out a command: the code to answer with; `data` and `answer` hold the rest. */
    synchronized int command(int op, int[] p, byte[] sent) {
        log.add(op);
        data = null;
        answer = new int[] {};
        if (op == 0x1002 || op == 0x1003) return OK;
        if (op == 0x1001) {
            data = info();
            return OK;
        }
        if (make.startsWith("Canon")) return canon(op, p, sent);
        if (make.startsWith("NIKON")) return nikon(op, p, sent);
        if (make.startsWith("Sony")) return sony(op, p, sent);
        return fuji(op, p, sent);
    }

    private byte[] part(int from, int size) {
        return java.util.Arrays.copyOfRange(PHOTO, from, Math.min(PHOTO.length, from + size));
    }

    private int canon(int op, int[] p, byte[] sent) {
        switch (op) {
            case 0x9101:
                data = card ? le(8).putInt(1).putInt(0x00010001).array() : le(8).putInt(1).putInt(0x00010000).array();
                return OK;
            case 0x9110: {
                ByteBuffer b = PtpLink.little(sent);
                if (b.getInt() != sent.length) return 0x2002;
                set.put(b.getInt(), b.getInt());
                return OK;
            }
            case 0x9116: {
                byte[] end = le(8).putInt(8).putInt(0).array();
                if (!set.containsKey(-1)) {
                    set.put(-1, 1);
                    data = join(le(16).putInt(16).putInt(0xC189).putInt(0xD1B0).putInt(1).array(),
                            le(16).putInt(16).putInt(0xC189).putInt(0xD11C).putInt(2).array(), end);
                } else if (canonAdded) {
                    canonAdded = false;
                    byte[] name = "IMG_0042.JPG\0\0\0\0".getBytes(StandardCharsets.US_ASCII);
                    ByteBuffer e = le((card ? 0x28 : 0x1C) + name.length);
                    e.putInt(0, e.capacity()).putInt(4, card ? 0xC181 : 0xC186).putInt(8, 0x77);
                    e.putShort(card ? 0x10 : 0x0C, (short) 0x3801).putInt(card ? 0x1C : 0x14, PHOTO.length);
                    System.arraycopy(name, 0, e.array(), card ? 0x28 : 0x1C, name.length);
                    data = join(e.array(), end);
                } else data = end;
                return OK;
            }
            case 0x9153:
                if (set.getOrDefault(0xD1B0, 0) != 2) return 0x2019;
                data = join(le(12).putInt(12).putInt(5).putInt(9).array(), le(8).putInt(8 + VIEW.length).putInt(1).array(), VIEW,
                        le(12).putInt(12).putInt(8).putInt(9).array());
                return OK;
            case 0x9128:
                if (p[0] == 2) {
                    if (!pressed) return 0x2002;
                    canonAdded = true;
                }
                pressed = p[0] == 1;
                return OK;
            case 0x1008:
                data = object(0x3801, PHOTO.length, "IMG_0042.JPG");
                return OK;
            case 0x101B:
                if (p[2] > 1 << 20) return 0x2002;
                data = part(p[1], p[2]);
                return OK;
            default:
                return OK;
        }
    }

    private int nikon(int op, int[] p, byte[] sent) {
        switch (op) {
            case 0x1004:
                data = le(8).putInt(1).putInt(card ? 0x00010001 : 0x00010000).array();
                return OK;
            case 0x1016:
                set.put(p[0], (int) sent[0]);
                return OK;
            case 0x9201:
                nikonView = true;
                nikonBusy = 2;
                return OK;
            case 0x90C8:
                return nikonBusy-- > 0 ? 0x2019 : OK;
            case 0x9203:
                if (!nikonView) return 0xA00B;
                data = join(new byte[384], VIEW);
                return OK;
            case 0x9207:
                if (p[1] != (card ? 0 : 1)) return 0x2002;
                nikonView = false;
                events.add(card ? new int[] {0x4002, 0x55} : new int[] {0xC101, 0});
                return OK;
            case 0x90C7: {
                ByteBuffer b = le(2 + events.size() * 6).putShort((short) events.size());
                for (int[] e; (e = events.poll()) != null; ) b.putShort((short) e[0]).putInt(e[1]);
                data = b.array();
                return OK;
            }
            case 0x1008:
                data = object(0x3801, PHOTO.length, "DSC_0007.NEF");
                return OK;
            case 0x1009:
                data = PHOTO;
                return OK;
            default:
                return OK;
        }
    }

    private int sony(int op, int[] p, byte[] sent) {
        switch (op) {
            case 0x9202:
                data = new byte[] {0x2C, 1, 0, 0, 0, 0};
                return OK;
            case 0x9205:
                set.put(p[0], (int) sent[0]);
                return OK;
            case 0x9207: {
                boolean down = sent[0] == 2;
                if (p[0] == 0xD2C1) sonyHalf = down;
                else {
                    if (down && !sonyHalf) return 0x2002;
                    if (!down && sonyFull) sonyWaiting = true;
                    sonyFull = down;
                }
                if (sonyWaiting && !down && p[0] == 0xD2C1) events.add(new int[] {0xC201, 0xFFFFC001});
                return OK;
            }
            case 0x9209:
                data = join(new byte[8], prop(0x5007, 4, 280, join(new byte[] {2}, le(6).putShort((short) 2).putShort((short) 280).putShort((short) 400).array(),
                                le(4).putShort((short) 1).putShort((short) 280).array())),
                        join(le(6).putShort((short) 0xD200).putShort((short) 0xFFFF).putShort((short) 0x0101).array(), text("a"), text("b"), new byte[1]),
                        prop(0xD213, 2, sonyFull ? 2 : 1, new byte[1]),
                        prop(0xD215, 4, sonyWaiting ? 0x8001 : 0, new byte[] {1, 0, 0, 0, 0, 1, 0}));
                return OK;
            case 0x1008:
                data = object(0xB101, PHOTO.length, "DSC00012.ARW");
                return OK;
            case 0x1009:
                if (p[0] == 0xFFFFC002) {
                    data = join(le(16).putInt(16).array(), VIEW);
                    return OK;
                }
                if (!sonyWaiting) throw new IllegalStateException("crashed");
                sonyWaiting = false;
                data = PHOTO;
                return OK;
            default:
                return OK;
        }
    }

    private int fuji(int op, int[] p, byte[] sent) {
        switch (op) {
            case 0x1016:
                set.put(p[0], sent[0] & 0xFF | sent[1] << 8);
                return OK;
            case 0x1015:
                data = new byte[] {2, 0};
                return OK;
            case 0x101C:
                fujiView = true;
                return OK;
            case 0x1018:
                fujiView = false;
                return OK;
            case 0x100E:
                if (fujiView) return 0x2019;
                if (set.get(0xD208) == 0x0304) fujiPhoto = true;
                return OK;
            case 0x1007:
                data = fujiPhoto ? le(12).putInt(2).putInt(1).putInt(0x99).array() : le(8).putInt(1).putInt(1).array();
                return OK;
            case 0x1008:
                data = p[0] == 0x80000001 ? object(0x3801, VIEW.length, "") : object(0x3801, PHOTO.length, "DSCF0003.JPG");
                return OK;
            case 0x1009:
                data = p[0] == 0x80000001 ? VIEW : PHOTO;
                return OK;
            default:
                return OK;
        }
    }

    // ---------------------------------------------------------------- over the network

    ServerSocket serve() throws IOException {
        ServerSocket server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        Thread t = new Thread(() -> {
            try (Socket c = server.accept()) {
                DataInputStream in = new DataInputStream(c.getInputStream());
                ByteBuffer hello = packet(in);
                if (hello.getInt(4) != 1) throw new IOException();
                c.getOutputStream().write(le(34).putInt(34).putInt(2).putInt(7).put(new byte[16]).put("EOS".getBytes(StandardCharsets.UTF_16LE)).array());
                try (Socket e = server.accept()) {
                    DataInputStream ein = new DataInputStream(e.getInputStream());
                    ByteBuffer join = packet(ein);
                    if (join.getInt(4) != 3 || join.getInt(8) != 7) throw new IOException();
                    e.getOutputStream().write(le(8).putInt(8).putInt(4).array());
                    e.getOutputStream().write(le(8).putInt(8).putInt(13).array()); // are you there?
                    while (true) network(in, c.getOutputStream());
                }
            } catch (IOException ignored) {
            }
        });
        t.setDaemon(true);
        t.start();
        return server;
    }

    private static ByteBuffer packet(DataInputStream in) throws IOException {
        int size = Integer.reverseBytes(in.readInt());
        ByteBuffer b = le(size).putInt(size);
        in.readFully(b.array(), 4, size - 4);
        return b;
    }

    private void network(DataInputStream in, OutputStream out) throws IOException {
        ByteBuffer b = packet(in);
        int phase = b.getInt(8), op = b.getShort(12) & 0xFFFF, id = b.getInt(14);
        b.position(18);
        int[] p = PtpLink.rest(b);
        byte[] sent = null;
        if (phase == 2) {
            ByteBuffer start = packet(in);
            if (start.getInt(4) != 9) throw new IOException();
            ByteBuffer end = packet(in);
            sent = java.util.Arrays.copyOfRange(end.array(), 12, end.limit());
            if (start.getLong(12) != sent.length) throw new IOException();
        }
        int code = command(op, p, sent);
        if (data != null && code == OK) {
            out.write(le(20).putInt(20).putInt(9).putInt(id).putLong(data.length).array());
            for (int at = 0; at < data.length; ) {
                int n = Math.min(100_000, data.length - at);
                out.write(le(12).putInt(12 + n).putInt(at + n == data.length ? 12 : 10).putInt(id).array());
                out.write(data, at, n);
                at += n;
            }
        }
        out.write(le(14 + answer.length * 4).putInt(14 + answer.length * 4).putInt(7).putShort((short) code).putInt(id).array());
    }

    // ---------------------------------------------------------------- over a cable

    PtpUsb.Pipe cable(boolean midSentence) {
        ArrayDeque<byte[]> transfers = new ArrayDeque<>();
        // What an earlier program asked for and never read.
        if (midSentence) transfers.add(le(12).putInt(12).putShort((short) 3).putShort((short) OK).putInt(55).array());
        return new PtpUsb.Pipe() {
            private int op, id;
            private int[] p;
            private boolean waiting;

            private void reply(byte[] sent) {
                int code = command(op, p, sent);
                if (data != null && code == OK) {
                    // Some cameras send the header by itself; whole packets end with an empty one.
                    byte[] head = le(12).putInt(12 + data.length).putShort((short) 2).putShort((short) op).putInt(id).array();
                    byte[] all = op == 0x1001 ? data : join(head, data);
                    if (op == 0x1001) transfers.add(head);
                    for (int at = 0; at < all.length; at += BLOCK)
                        transfers.add(java.util.Arrays.copyOfRange(all, at, Math.min(all.length, at + BLOCK)));
                    if (all.length % 512 == 0) transfers.add(new byte[0]);
                }
                transfers.add(le(12).putInt(12).putShort((short) 3).putShort((short) code).putInt(id).array());
            }

            @Override
            public int read(byte[] to, int timeout) {
                byte[] t = transfers.poll();
                if (t == null) return -1;
                System.arraycopy(t, 0, to, 0, t.length);
                return t.length;
            }

            @Override
            public boolean write(byte[] bytes, int timeout) {
                ByteBuffer b = PtpLink.little(bytes);
                int type = b.getShort(4);
                if (type == 2) reply(java.util.Arrays.copyOfRange(bytes, 12, bytes.length));
                else {
                    op = b.getShort(6) & 0xFFFF;
                    id = b.getInt(8);
                    b.position(12);
                    p = PtpLink.rest(b);
                    waiting = op == 0x9110 || op == 0x1016 || op == 0x9205 || op == 0x9207 && make.startsWith("Sony");
                    if (!waiting) reply(null);
                }
                return true;
            }

            @Override
            public byte[] event() {
                int[] e = make.startsWith("NIKON") ? null : events.poll();
                return e == null ? null : le(16).putInt(16).putShort((short) 4).putShort((short) e[0]).putInt(0).putInt(e[1]).array();
            }

            @Override
            public void reset() {
                transfers.clear();
            }

            @Override
            public void close() {}
        };
    }
}
