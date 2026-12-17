package com.editphoto.app.tether;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;

/**
 * Carries commands of the Picture Transfer Protocol (ISO 15740), which practically every camera
 * speaks. The same commands travel over USB and over the network; only the packaging differs.
 */
abstract class PtpLink implements Closeable {
    static final int OK = 0x2001;

    static final class Reply {
        int code;
        int[] params = {};
        byte[] data = {};

        boolean ok() {
            return code == OK;
        }

        int param(int i) {
            return i < params.length ? params[i] : 0;
        }
    }

    private int transaction;

    /** Opens the session; everything else needs one. */
    void openSession() throws IOException {
        transaction = 0;
        int code = run(0x1002, 1).code;
        if (code != OK && code != 0x201E /* already open */) throw new IOException("OpenSession: " + Integer.toHexString(code));
        transaction = 1;
    }

    /** The number the last command went by. */
    int lastTransaction() {
        return transaction - 1;
    }

    /** A command that sends nothing along; whatever the camera sends back is in the reply. */
    Reply run(int op, int... params) throws IOException {
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        Reply reply = exchange(op, params, transaction++, null, data);
        reply.data = data.toByteArray();
        return reply;
    }

    /** A command with data for the camera. */
    Reply send(int op, byte[] data, int... params) throws IOException {
        return exchange(op, params, transaction++, data, new ByteArrayOutputStream());
    }

    /** A command whose answer may be too large to hold in memory. */
    Reply fetch(int op, OutputStream to, int... params) throws IOException {
        return exchange(op, params, transaction++, null, to);
    }

    protected abstract Reply exchange(int op, int[] params, int id, byte[] send, OutputStream receive) throws IOException;

    @Override
    public abstract void close();

    /** Something the camera reported by itself, as its code and up to three values; null if nothing. */
    abstract int[] event() throws IOException;

    static ByteBuffer little(int size) {
        return ByteBuffer.allocate(size).order(ByteOrder.LITTLE_ENDIAN);
    }

    static ByteBuffer little(byte[] bytes) {
        return ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
    }

    /** The values that fill the rest of a packet. */
    static int[] rest(ByteBuffer b) {
        int[] values = new int[Math.min(5, b.remaining() / 4)];
        for (int i = 0; i < values.length; i++) values[i] = b.getInt();
        return values;
    }
}
