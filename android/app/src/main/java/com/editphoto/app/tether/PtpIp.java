package com.editphoto.app.tether;

import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import javax.net.SocketFactory;

/** The protocol over the network (PTP/IP): one connection for commands, one for events. */
final class PtpIp extends PtpLink {
    static final int PORT = 15740;

    private static final int INIT = 1, INIT_OK = 2, EVENTS = 3, EVENTS_OK = 4, INIT_FAIL = 5, COMMAND = 6,
            RESPONSE = 7, EVENT = 8, DATA_START = 9, DATA = 10, DATA_END = 12, PING = 13, PONG = 14;
    private static final int TIMEOUT = 20_000;
    /** The first time, somebody has to confirm this phone on the camera's own screen. */
    private static final int PAIRING_TIMEOUT = 60_000;
    private static final int BLOCK = 65_536;
    private static final int LARGEST = 64 << 20;

    private final Socket commands, events;
    private final DataInputStream in, eventsIn;
    private final byte[] block = new byte[BLOCK];
    final String cameraName;

    PtpIp(SocketFactory sockets, String address, int port, byte[] guid, String ownName) throws IOException {
        commands = sockets.createSocket();
        events = sockets.createSocket();
        try {
            commands.setTcpNoDelay(true);
            commands.connect(new InetSocketAddress(address, port), 5000);
            commands.setSoTimeout(PAIRING_TIMEOUT);
            in = new DataInputStream(commands.getInputStream());
            byte[] name = (ownName + "\0").getBytes(StandardCharsets.UTF_16LE);
            commands.getOutputStream().write(
                    packet(INIT, 16 + name.length + 4).put(guid, 0, 16).put(name).putInt(0x00010000).array());
            ByteBuffer ack = next(in);
            int type = ack.getInt(4);
            if (type == INIT_FAIL) throw new Denied();
            if (type != INIT_OK || ack.limit() < 28) throw new IOException("Not a camera");
            int connection = ack.getInt(8);
            StringBuilder theirs = new StringBuilder();
            for (int i = 28; i + 1 < ack.limit() && ack.getChar(i) != 0; i += 2) theirs.append(ack.getChar(i));
            cameraName = theirs.toString();

            events.connect(new InetSocketAddress(address, port), 5000);
            events.setSoTimeout(TIMEOUT);
            eventsIn = new DataInputStream(events.getInputStream());
            events.getOutputStream().write(packet(EVENTS, 4).putInt(connection).array());
            if (next(eventsIn).getInt(4) != EVENTS_OK) throw new IOException("The camera refused the event connection");
            commands.setSoTimeout(TIMEOUT);
        } catch (IOException e) {
            close();
            if (e instanceof Denied)
                throw new Remote.Refusal("Máy ảnh từ chối kết nối. Hãy chấp nhận điện thoại này trên màn hình máy ảnh rồi thử lại.");
            throw e;
        }
    }

    private static final class Denied extends IOException {}

    private static ByteBuffer packet(int type, int extra) {
        return little(8 + extra).putInt(8 + extra).putInt(type);
    }

    /** One whole packet, header included. */
    private static ByteBuffer next(DataInputStream in) throws IOException {
        int size = Integer.reverseBytes(in.readInt());
        if (size < 8 || size > LARGEST) throw new IOException("Broken packet from the camera");
        ByteBuffer b = little(size).putInt(size);
        in.readFully(b.array(), 4, size - 4);
        b.position(0);
        return b;
    }

    @Override
    protected Reply exchange(int op, int[] params, int id, byte[] send, OutputStream receive) throws IOException {
        OutputStream out = commands.getOutputStream();
        ByteBuffer request = packet(COMMAND, 10 + params.length * 4);
        request.putInt(send != null ? 2 : 1).putShort((short) op).putInt(id);
        for (int p : params) request.putInt(p);
        out.write(request.array());
        if (send != null) {
            out.write(packet(DATA_START, 12).putInt(id).putLong(send.length).array());
            out.write(packet(DATA_END, 4 + send.length).putInt(id).put(send).array());
        }
        while (true) {
            int size = Integer.reverseBytes(in.readInt());
            int type = Integer.reverseBytes(in.readInt());
            if (size < 8) throw new IOException("Broken packet from the camera");
            int left = size - 8;
            if (type == DATA || type == DATA_END) {
                in.readInt();
                left -= 4;
                while (left > 0) {
                    int n = in.read(block, 0, Math.min(left, BLOCK));
                    if (n < 0) throw new IOException("The camera hung up");
                    receive.write(block, 0, n);
                    left -= n;
                }
                continue;
            }
            if (left > 1024) throw new IOException("Broken packet from the camera");
            ByteBuffer b = little(left);
            in.readFully(b.array());
            if (type != RESPONSE) continue; // the announcement of data says nothing that is needed
            if (left < 6) throw new IOException("Broken packet from the camera");
            Reply reply = new Reply();
            reply.code = b.getShort() & 0xFFFF;
            b.getInt();
            reply.params = rest(b);
            return reply;
        }
    }

    @Override
    int[] event() throws IOException {
        while (eventsIn.available() >= 8) {
            ByteBuffer b = next(eventsIn);
            int type = b.getInt(4);
            if (type == PING) events.getOutputStream().write(packet(PONG, 0).array());
            if (type != EVENT || b.limit() < 14) continue;
            int code = b.getShort(8) & 0xFFFF;
            b.position(14);
            int[] values = rest(b);
            return new int[] {code, values.length > 0 ? values[0] : 0, values.length > 1 ? values[1] : 0};
        }
        return null;
    }

    @Override
    public void close() {
        try {
            commands.close();
        } catch (IOException ignored) {
        }
        try {
            events.close();
        } catch (IOException ignored) {
        }
    }
}
