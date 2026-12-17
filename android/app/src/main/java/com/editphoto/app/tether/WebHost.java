package com.editphoto.app.tether;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayDeque;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * The way in for EditPhoto in a computer's browser, which can speak nothing but HTTP. Any website
 * may knock here, so as for a phone, only who proves to know the code gets further.
 *
 * GET /hello gives a nonce, /enter takes the proof and gives a token, /next waits for a picture,
 * /shoot, /flip and /leave speak for themselves. All of it is in the address, as headers of its
 * own would make the browser ask twice.
 */
final class WebHost implements Closeable {
    static final int PORT = 47821;
    private static final int LINE = 4096, NONCES = 32, THREADS = 12;
    private static final long WAIT = 3000, SILENCE = 10_000;

    private final PhoneHost host;
    private final ServerSocket server;
    private final SecureRandom random = new SecureRandom();
    private final Set<Socket> sockets = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private final ExecutorService threads =
            new ThreadPoolExecutor(0, THREADS, 10, TimeUnit.SECONDS, new SynchronousQueue<>());
    /** Those handed out and not used; the oldest are forgotten. */
    private final Map<String, byte[]> nonces = new LinkedHashMap<String, byte[]>() {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, byte[]> eldest) {
            return size() > NONCES;
        }
    };
    private volatile Page page;
    private volatile boolean closed;

    WebHost(PhoneHost host, int port) throws IOException {
        this.host = host;
        server = new ServerSocket();
        server.setReuseAddress(true);
        server.bind(new InetSocketAddress(port));
        Thread thread = new Thread(this::serve, "WebHost");
        thread.setDaemon(true);
        thread.start();
    }

    int port() {
        return server.getLocalPort();
    }

    private static final class Item {
        final byte kind;
        final String name;
        final byte[] data;
        final int id;

        Item(byte kind, String name, byte[] data, int id) {
            this.kind = kind;
            this.name = name;
            this.data = data;
            this.id = id;
        }
    }

    /** The page in control. Guarded by itself. */
    private final class Page implements PhoneHost.Guest {
        final String token;
        private final ArrayDeque<Item> items = new ArrayDeque<>();
        private int ids, serving;
        private long heard = System.nanoTime();
        private boolean gone;

        Page(String token) {
            this.token = token;
        }

        @Override
        public synchronized void send(byte kind, String name, byte[] data) throws IOException {
            if (gone) throw new IOException("The page is gone");
            Item item = new Item(kind, name, data, ++ids);
            items.add(item);
            notifyAll();
            // A photo only counts as sent once the page says that it has all of it.
            while (kind == PhoneHost.PHOTO && items.contains(item)) {
                if (gone || silent()) throw new IOException("The page is gone");
                try {
                    wait(500);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IOException(e);
                }
            }
        }

        synchronized boolean silent() {
            return serving == 0 && System.nanoTime() - heard > SILENCE * 1_000_000;
        }

        synchronized void serving(int by) {
            serving += by;
            heard = System.nanoTime();
        }

        /** The photo with this number has arrived. */
        synchronized void arrived(int id) {
            items.removeIf((i) -> i.id == id);
            notifyAll();
        }

        /** The next thing to show, if there is one soon. */
        synchronized Item next() throws InterruptedException {
            if (items.isEmpty()) {
                host.wish(PhoneHost.WANT);
                wait(WAIT);
            }
            Item item = items.peek();
            if (item != null && item.kind != PhoneHost.PHOTO) items.remove();
            return item;
        }

        @Override
        public synchronized void close() {
            gone = true;
            notifyAll();
        }
    }

    /** Lets go of a page that was closed without a word. */
    void sweep() {
        Page now = page;
        if (now != null && now.silent()) leave(now);
    }

    private void leave(Page who) {
        who.close();
        if (page == who) page = null;
        host.leave(who);
    }

    // ---------------------------------------------------------------- HTTP

    private void serve() {
        while (!closed) {
            try {
                Socket s = server.accept();
                sockets.add(s);
                try {
                    threads.execute(() -> converse(s));
                } catch (java.util.concurrent.RejectedExecutionException full) {
                    sockets.remove(s);
                    s.close();
                }
            } catch (IOException e) {
                // Closed, or a connection that broke before it began.
            }
        }
    }

    private void converse(Socket socket) {
        try (Socket s = socket) {
            s.setTcpNoDelay(true);
            s.setSoTimeout(15_000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            while (!closed && answer(in, out)) ;
        } catch (IOException | InterruptedException | RuntimeException e) {
            // The browser hung up, or it was no browser.
        } finally {
            sockets.remove(socket);
        }
    }

    private static String line(InputStream in) throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        for (int b; (b = in.read()) != '\n'; ) {
            if (b < 0 || line.size() > LINE) throw new IOException("Not a request");
            if (b != '\r') line.write(b);
        }
        return new String(line.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private boolean answer(InputStream in, OutputStream out) throws IOException, InterruptedException {
        String[] request = line(in).split(" ");
        if (request.length != 3 || !request[2].startsWith("HTTP/1.")) return false;
        int headers = 0;
        for (String header; !(header = line(in)).isEmpty(); ) {
            if (++headers > 60) return false;
            // Nothing here takes a body, so one that comes anyway ends the conversation.
            String h = header.toLowerCase(java.util.Locale.ROOT).replace(" ", "");
            if (h.startsWith("transfer-encoding:") || h.startsWith("content-length:") && !h.equals("content-length:0")) return false;
        }
        int mark = request[1].indexOf('?');
        String path = mark < 0 ? request[1] : request[1].substring(0, mark);
        Map<String, String> given = new HashMap<>();
        if (mark >= 0) {
            for (String part : request[1].substring(mark + 1).split("&")) {
                int equals = part.indexOf('=');
                if (equals > 0) given.put(part.substring(0, equals), URLDecoder.decode(part.substring(equals + 1), "UTF-8"));
            }
        }
        if (path.equals("/hello")) hello(out);
        else if (path.equals("/enter")) enter(out, given);
        else {
            Page now = page;
            String token = given.get("token");
            if (now == null || token == null || !java.security.MessageDigest.isEqual(token.getBytes(StandardCharsets.UTF_8), now.token.getBytes(StandardCharsets.UTF_8))) {
                reply(out, "410 Gone", null);
                return true;
            }
            now.serving(1);
            try {
                serve(out, now, path, given.get("got"));
            } finally {
                now.serving(-1);
            }
        }
        return true;
    }

    private void serve(OutputStream out, Page now, String path, String got) throws IOException, InterruptedException {
        if (got != null && !got.isEmpty()) now.arrived(Integer.parseInt(got));
        switch (path) {
            case "/next":
                Item item = now.next();
                if (item == null) reply(out, "204 No Content", null);
                else reply(out, "200 OK", item);
                return;
            case "/shoot":
                host.wish(PhoneHost.SHOOT);
                break;
            case "/flip":
                host.wish(PhoneHost.FLIP);
                break;
            case "/leave":
                leave(now);
                break;
            default:
                reply(out, "404 Not Found", null);
                return;
        }
        reply(out, "204 No Content", null);
    }

    private String random(int bytes) {
        byte[] some = new byte[bytes];
        random.nextBytes(some);
        return hex(some);
    }

    static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder();
        for (byte b : bytes) s.append(String.format("%02x", b));
        return s.toString();
    }

    private static byte[] unhex(String s) {
        byte[] bytes = new byte[s.length() / 2];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return bytes;
    }

    private void hello(OutputStream out) throws IOException {
        String nonce = random(PhoneHost.NONCE);
        synchronized (nonces) {
            nonces.put(nonce, unhex(nonce));
        }
        text(out, "200 OK", PhoneHost.MARK + nonce + host.name());
    }

    private void enter(OutputStream out, Map<String, String> given) throws IOException {
        byte[] nonce;
        synchronized (nonces) {
            nonce = nonces.remove(given.get("nonce"));
        }
        String proof = given.get("proof"), name = given.get("name");
        if (nonce == null || proof == null || proof.length() != 64) {
            reply(out, "400 Bad Request", null);
            return;
        }
        if (!host.knows(nonce, unhex(proof))) {
            reply(out, "403 Forbidden", null);
            return;
        }
        Page entering = new Page(random(16));
        sweep();
        boolean free = host.enter(entering, name == null ? "Máy tính" : name.substring(0, Math.min(60, name.length())));
        if (free) page = entering;
        if (free) text(out, "200 OK", entering.token);
        else reply(out, "409 Conflict", null);
    }

    private void text(OutputStream out, String status, String text) throws IOException {
        reply(out, status, new Item((byte) 0, null, text.getBytes(StandardCharsets.UTF_8), 0));
    }

    private static void reply(OutputStream out, String status, Item item) throws IOException {
        StringBuilder head = new StringBuilder("HTTP/1.1 ").append(status).append("\r\n")
                .append("Access-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: X-Kind, X-Name, X-Id\r\n")
                .append("Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n");
        if (item != null) {
            boolean picture = item.kind == PhoneHost.FRAME || item.kind == PhoneHost.PHOTO;
            head.append("Content-Type: ").append(picture ? "image/jpeg" : "text/plain; charset=utf-8").append("\r\n");
            if (item.id > 0) head.append("X-Kind: ").append(item.kind).append("\r\nX-Id: ").append(item.id).append("\r\n");
            if (item.name != null) head.append("X-Name: ").append(item.name.replaceAll("[^\\w.\\- ]", "_")).append("\r\n");
        }
        // 204 never has contents, and must not speak of their length.
        if (!status.startsWith("204")) head.append("Content-Length: ").append(item == null ? 0 : item.data.length).append("\r\n");
        out.write(head.append("\r\n").toString().getBytes(StandardCharsets.ISO_8859_1));
        if (item != null) out.write(item.data);
        out.flush();
    }

    @Override
    public void close() {
        closed = true;
        Page now = page;
        if (now != null) now.close();
        try {
            server.close();
        } catch (IOException ignored) {
        }
        for (Socket s : sockets) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        threads.shutdownNow();
    }
}
