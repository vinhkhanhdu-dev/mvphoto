package com.editphoto.app.tether;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * This phone as the camera of another one, or of a computer's browser (see WebHost). The other side
 * has to know the code shown on this screen; it proves that without sending it. One at a time, over
 * the local network only.
 *
 * Between phones, messages are a kind (one byte), a length (four bytes) and the contents.
 */
final class PhoneHost implements Closeable {
    static final int PORT = 47820;
    static final byte HELLO = 1, PROOF = 2, WELCOME = 3, DENIED = 4, FRAME = 5, PHOTO = 6, PROBLEM = 7,
            WANT = 10, SHOOT = 11, FLIP = 12;
    static final String MARK = "EditPhoto1";
    static final int NONCE = 16;
    /** After this many wrong codes the code is spent, so that it cannot be found by trying. */
    private static final int TRIES = 5;
    private static final int SILENCE = 15_000;

    /** What the other phone has asked for since the last look. */
    static final class Wishes {
        String guest;
        boolean frame, shoot, flip, locked;
    }

    /** Whoever is in control, however it is connected. */
    interface Guest extends Closeable {
        /** The name is that of a photo. */
        void send(byte kind, String name, byte[] data) throws IOException;

        @Override
        void close();
    }

    private final ServerSocket server;
    private final WebHost web;
    private final String name;
    private final byte[] code;
    private final SecureRandom random = new SecureRandom();
    private Guest inside;
    private Wishes wishes = new Wishes();
    private String guest;
    private int wrong;
    private volatile boolean closed;

    PhoneHost(String name, String code, int port, int webPort) throws IOException {
        this.name = name;
        this.code = code.getBytes(StandardCharsets.UTF_8);
        server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(port));
        try {
            web = new WebHost(this, webPort);
        } catch (IOException e) {
            server.close();
            throw e;
        }
        Thread thread = new Thread(this::serve, "PhoneHost");
        thread.setDaemon(true);
        thread.start();
    }

    int port() {
        return server.getLocalPort();
    }

    int webPort() {
        return web.port();
    }

    String name() {
        return name;
    }

    /** Whether this answer to the nonce shows that the code is known. */
    synchronized boolean knows(byte[] nonce, byte[] given) throws IOException {
        boolean right = wrong < TRIES && MessageDigest.isEqual(given, proof(code, nonce));
        wrong = right ? 0 : wrong + 1;
        notifyAll();
        return right;
    }

    /** False if someone else is in control already. */
    synchronized boolean enter(Guest who, String called) {
        if (inside != null || closed) return false;
        inside = who;
        guest = called;
        wishes = new Wishes();
        notifyAll();
        return true;
    }

    synchronized void leave(Guest who) {
        if (inside != who) return;
        inside = null;
        guest = null;
        notifyAll();
    }

    synchronized void wish(byte kind) {
        if (kind == WANT) wishes.frame = true;
        else if (kind == SHOOT) wishes.shoot = true;
        else if (kind == FLIP) wishes.flip = true;
        notifyAll();
    }

    /** Another phone, at the far end of a socket. */
    private static final class Phone implements Guest {
        private final Socket socket;
        private final DataOutputStream out;

        Phone(Socket socket, DataOutputStream out) {
            this.socket = socket;
            this.out = out;
        }

        @Override
        public void send(byte kind, String name, byte[] data) throws IOException {
            if (name == null) {
                write(out, kind, data);
                return;
            }
            byte[] title = name.getBytes(StandardCharsets.UTF_8);
            synchronized (out) {
                out.writeByte(kind);
                out.writeInt(2 + title.length + data.length);
                out.writeShort(title.length);
                out.write(title);
                out.write(data);
                out.flush();
            }
        }

        @Override
        public void close() {
            try {
                socket.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void serve() {
        while (!closed) {
            Guest phone = null;
            try (Socket s = server.accept()) {
                s.setTcpNoDelay(true);
                s.setSoTimeout(4000);
                DataInputStream in = new DataInputStream(s.getInputStream());
                DataOutputStream o = new DataOutputStream(s.getOutputStream());
                phone = new Phone(s, o);
                if (!greet(in, o, phone)) continue;
                s.setSoTimeout(SILENCE);
                listen(in);
            } catch (IOException e) {
                // It left, or it was only looking who is here.
            } finally {
                if (phone != null) leave(phone);
            }
        }
    }

    /** Lets the other phone in if it knows the code. */
    private boolean greet(DataInputStream in, DataOutputStream o, Guest phone) throws IOException {
        byte[] nonce = new byte[NONCE];
        random.nextBytes(nonce);
        byte[] title = (MARK + name).getBytes(StandardCharsets.UTF_8);
        byte[] hello = new byte[NONCE + title.length];
        System.arraycopy(nonce, 0, hello, 0, NONCE);
        System.arraycopy(title, 0, hello, NONCE, title.length);
        write(o, HELLO, hello);
        if (in.readByte() != PROOF) return false;
        int length = in.readInt();
        if (length < 32 || length > 256) return false;
        byte[] answer = new byte[length];
        in.readFully(answer);
        if (!knows(nonce, java.util.Arrays.copyOf(answer, 32))) {
            write(o, DENIED, new byte[0]);
            return false;
        }
        web.sweep();
        if (!enter(phone, new String(answer, 32, length - 32, StandardCharsets.UTF_8))) {
            write(o, PROBLEM, "Máy kia đang được máy khác điều khiển.".getBytes(StandardCharsets.UTF_8));
            return false;
        }
        write(o, WELCOME, new byte[0]);
        return true;
    }

    private void listen(DataInputStream in) throws IOException {
        while (!closed) {
            byte kind = in.readByte();
            if (in.readInt() != 0) throw new IOException("Unexpected message");
            wish(kind);
        }
    }

    /** Waits a moment for the other phone to ask for something. */
    Wishes next(long ms) throws InterruptedException {
        web.sweep();
        return look(ms);
    }

    private synchronized Wishes look(long ms) throws InterruptedException {
        if (!wishes.frame && !wishes.shoot && !wishes.flip && !closed) wait(ms);
        Wishes now = wishes;
        now.guest = guest;
        now.locked = wrong >= TRIES;
        wishes = new Wishes();
        return now;
    }

    void sendFrame(byte[] jpeg) throws IOException {
        inside().send(FRAME, null, jpeg);
    }

    void sendPhoto(String file, byte[] data) throws IOException {
        inside().send(PHOTO, file, data);
    }

    /** Tells the other phone why there is no photo. */
    void sendProblem(String message) throws IOException {
        inside().send(PROBLEM, null, message.getBytes(StandardCharsets.UTF_8));
    }

    private synchronized Guest inside() throws IOException {
        if (inside == null) throw new IOException("Nobody is connected");
        return inside;
    }

    static void write(DataOutputStream o, byte kind, byte[] contents) throws IOException {
        synchronized (o) {
            // In one piece: small parts sent separately wait for each other on the way.
            byte[] all = new byte[5 + contents.length];
            java.nio.ByteBuffer.wrap(all).put(kind).putInt(contents.length).put(contents);
            o.write(all);
            o.flush();
        }
    }

    static byte[] proof(byte[] code, byte[] nonce) throws IOException {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(code, "HmacSHA256"));
            return mac.doFinal(nonce);
        } catch (GeneralSecurityException e) {
            throw new IOException(e);
        }
    }

    @Override
    public void close() {
        closed = true;
        try {
            server.close();
        } catch (IOException ignored) {
        }
        web.close();
        Guest last;
        synchronized (this) {
            last = inside;
            notifyAll();
        }
        if (last != null) last.close();
    }
}
