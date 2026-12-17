package com.editphoto.app.tether;

import static com.editphoto.app.tether.PhoneHost.*;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import javax.net.SocketFactory;

/** Another phone, seen from the one that presses the shutter. */
final class PhoneRemote implements Remote {
    private static final int LARGEST = 100 << 20;
    private static final long SILENCE = 15_000_000_000L;

    private final Socket socket;
    private final DataInputStream in;
    private final DataOutputStream out;
    private final File folder;
    private final String name;
    private List<Shot> shots = new ArrayList<>();
    private String problem;
    private boolean asked;
    private long heard = System.nanoTime();

    PhoneRemote(SocketFactory sockets, String address, int port, String code, String ownName, File folder) throws IOException {
        this.folder = folder;
        socket = sockets.createSocket();
        try {
            socket.setTcpNoDelay(true);
            socket.connect(new InetSocketAddress(address, port), 5000);
            socket.setSoTimeout(5000);
            in = new DataInputStream(socket.getInputStream());
            out = new DataOutputStream(socket.getOutputStream());
            byte[] hello = hello(in);
            name = new String(hello, NONCE + MARK.length(), hello.length - NONCE - MARK.length(), StandardCharsets.UTF_8);
            byte[] title = ownName.getBytes(StandardCharsets.UTF_8);
            byte[] answer = Arrays.copyOf(proof(code.getBytes(StandardCharsets.UTF_8), Arrays.copyOf(hello, NONCE)), 32 + Math.min(200, title.length));
            System.arraycopy(title, 0, answer, 32, answer.length - 32);
            write(out, PROOF, answer);
            byte kind = in.readByte();
            int length = in.readInt();
            if (kind == PROBLEM && length > 0 && length < 1000) {
                byte[] reason = new byte[length];
                in.readFully(reason);
                throw new Refusal(new String(reason, StandardCharsets.UTF_8));
            }
            if (kind != WELCOME) throw new Refusal("Mã kết nối không đúng. Xem lại mã trên màn hình điện thoại kia.");
        } catch (IOException e) {
            socket.close();
            throw e;
        }
    }

    private static byte[] hello(DataInputStream in) throws IOException {
        if (in.readByte() != HELLO) throw new IOException("Not EditPhoto");
        int length = in.readInt();
        if (length < NONCE + MARK.length() || length > 512) throw new IOException("Not EditPhoto");
        byte[] hello = new byte[length];
        in.readFully(hello);
        if (!new String(hello, NONCE, MARK.length(), StandardCharsets.UTF_8).equals(MARK)) throw new IOException("Not EditPhoto");
        return hello;
    }

    /** The name of the phone that has just been called, without asking to be let in. */
    static String nameOf(Socket socket) throws IOException {
        socket.setSoTimeout(1500);
        byte[] hello = hello(new DataInputStream(socket.getInputStream()));
        return new String(hello, NONCE + MARK.length(), hello.length - NONCE - MARK.length(), StandardCharsets.UTF_8);
    }

    @Override
    public String name() {
        return name;
    }

    @Override
    public boolean hasView() {
        return true;
    }

    @Override
    public byte[] frame() throws IOException {
        if (!asked) write(out, WANT, new byte[0]);
        asked = true;
        while (true) {
            byte kind;
            try {
                socket.setSoTimeout(250);
                kind = in.readByte();
            } catch (SocketTimeoutException e) {
                // Quiet while it takes a photo; quiet for long, and it is gone.
                if (System.nanoTime() - heard > SILENCE) throw new IOException("The other phone went quiet");
                return null;
            }
            socket.setSoTimeout(10_000);
            int length = in.readInt();
            if (length < 0 || length > LARGEST) throw new IOException("Unexpected message");
            heard = System.nanoTime();
            if (kind == PHOTO) {
                receive(length);
                return null;
            }
            byte[] contents = new byte[length];
            in.readFully(contents);
            if (kind == FRAME) {
                asked = false;
                return contents;
            }
            if (kind == PROBLEM) {
                problem = new String(contents, StandardCharsets.UTF_8);
                return null;
            }
        }
    }

    private void receive(int length) throws IOException {
        int titled = in.readUnsignedShort();
        if (titled > 200 || titled + 2 > length) throw new IOException("Unexpected message");
        byte[] title = new byte[titled];
        in.readFully(title);
        File file = File.createTempFile("shot", ".tmp", folder);
        byte[] block = new byte[1 << 16];
        boolean whole = false;
        try (OutputStream to = new FileOutputStream(file)) {
            for (int left = length - 2 - titled; left > 0; ) {
                int n = in.read(block, 0, Math.min(left, block.length));
                if (n < 0) throw new IOException("The other phone hung up");
                to.write(block, 0, n);
                left -= n;
            }
            whole = true;
        } finally {
            if (!whole) file.delete();
        }
        shots.add(new Shot(file, new String(title, StandardCharsets.UTF_8).replaceAll("[^\\w.\\- ]", "_")));
    }

    @Override
    public void shoot() throws IOException {
        write(out, SHOOT, new byte[0]);
    }

    @Override
    public void flip() throws IOException {
        write(out, FLIP, new byte[0]);
    }

    @Override
    public List<Shot> collect() throws IOException {
        if (problem != null) {
            String message = problem;
            problem = null;
            throw new Refusal(message);
        }
        List<Shot> now = shots;
        shots = new ArrayList<>();
        return now;
    }

    @Override
    public void close() {
        try {
            socket.close();
        } catch (IOException ignored) {
        }
    }
}
