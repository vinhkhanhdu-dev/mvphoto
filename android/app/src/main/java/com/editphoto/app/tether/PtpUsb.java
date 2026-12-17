package com.editphoto.app.tether;

import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;

/** The protocol over a USB cable. */
final class PtpUsb extends PtpLink {
    /** The two directions of the cable, and the side channel for events. */
    interface Pipe {
        int BLOCK = 16384;

        /** Reads one transfer of at most BLOCK bytes: how many came, or -1 if none did in time. */
        int read(byte[] to, int timeout);

        boolean write(byte[] data, int timeout);

        /** One event packet, or null. Does not wait. */
        byte[] event() throws IOException;

        /** Puts the camera back to the start after a program left it mid-sentence. */
        void reset();

        void close();
    }

    private static final int COMMAND = 1, DATA = 2, RESPONSE = 3;
    /** Focusing with a slow lens holds the answer back for many seconds. */
    private static final int TIMEOUT = 20_000;

    private final Pipe pipe;
    private final byte[] block = new byte[Pipe.BLOCK];
    private int at, filled;
    private int timeout = TIMEOUT;

    PtpUsb(Pipe pipe) {
        this.pipe = pipe;
    }

    @Override
    void openSession() throws IOException {
        timeout = 4000;
        try {
            super.openSession();
        } catch (IOException e) {
            pipe.reset();
            at = filled = 0;
            super.openSession();
        } finally {
            timeout = TIMEOUT;
        }
    }

    @Override
    protected Reply exchange(int op, int[] params, int id, byte[] send, OutputStream receive) throws IOException {
        ByteBuffer command = header(COMMAND, op, id, params.length * 4);
        for (int p : params) command.putInt(p);
        write(command);
        if (send != null) write(header(DATA, op, id, send.length).put(send));

        while (true) {
            ByteBuffer head = little(read(12));
            // Up to 4 GB, hence not an int.
            long size = (head.getInt() & 0xFFFFFFFFL) - 12;
            int type = head.getShort();
            int code = head.getShort() & 0xFFFF;
            int of = head.getInt();
            if (size < 0) throw new IOException("Broken packet from the camera");
            if (type == DATA) {
                while (size > 0) {
                    if (at == filled) fill();
                    int n = (int) Math.min(size, filled - at);
                    receive.write(block, at, n);
                    at += n;
                    size -= n;
                }
            } else if (type == RESPONSE) {
                if (size > 64) throw new IOException("Broken packet from the camera");
                int[] values = rest(little(read((int) size)));
                // Left over from a program that did not wait for its answer.
                if (op == 0x1002 && of != id) continue;
                Reply reply = new Reply();
                reply.code = code;
                reply.params = values;
                return reply;
            } else throw new IOException("Broken packet from the camera");
        }
    }

    private static ByteBuffer header(int type, int code, int id, int extra) {
        return little(12 + extra).putInt(12 + extra).putShort((short) type).putShort((short) code).putInt(id);
    }

    private void write(ByteBuffer data) throws IOException {
        if (!pipe.write(data.array(), timeout)) throw new IOException("The camera takes no commands");
    }

    private void fill() throws IOException {
        // Transfers of exactly a whole number of packets are followed by an empty one.
        for (int tries = 0; tries < 5; tries++) {
            int n = pipe.read(block, timeout);
            if (n < 0) break;
            if (n > 0) {
                at = 0;
                filled = n;
                return;
            }
        }
        throw new IOException("The camera does not answer");
    }

    private byte[] read(int size) throws IOException {
        byte[] out = new byte[size];
        for (int done = 0; done < size; ) {
            if (at == filled) fill();
            int n = Math.min(size - done, filled - at);
            System.arraycopy(block, at, out, done, n);
            at += n;
            done += n;
        }
        return out;
    }

    @Override
    int[] event() throws IOException {
        byte[] packet = pipe.event();
        if (packet == null || packet.length < 12) return null;
        ByteBuffer b = little(packet);
        b.position(6);
        int code = b.getShort() & 0xFFFF;
        b.position(12);
        int[] values = rest(b);
        return new int[] {code, values.length > 0 ? values[0] : 0, values.length > 1 ? values[1] : 0};
    }

    @Override
    public void close() {
        pipe.close();
    }
}
