package com.editphoto.app.tether;

import static org.junit.Assert.*;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.file.Files;
import java.util.Collections;
import java.util.List;
import javax.net.SocketFactory;
import org.junit.Test;

public class TetherTest {
    private final File folder = Files.createTempDirectory("tether").toFile();

    public TetherTest() throws IOException {}

    private static FakeCamera canon() {
        return new FakeCamera("Canon Inc.", "Canon EOS R6", 0x1001, 0x101B, 0x9110, 0x9116, 0x9128, 0x9129, 0x9153, 0x911D);
    }

    private static FakeCamera nikon() {
        return new FakeCamera("NIKON CORPORATION", "D750", 0x1001, 0x9201, 0x9203, 0x9207, 0x90C7);
    }

    private static FakeCamera sony() {
        return new FakeCamera("Sony Corporation", "ILCE-6400", 0x1001, 0x9201, 0x9207, 0x9209);
    }

    private static FakeCamera fuji() {
        return new FakeCamera("FUJIFILM", "X-T4", 0x1001, 0x100E, 0x101C);
    }

    private static byte[] view(Remote r) throws IOException {
        for (int i = 0; i < 200; i++) {
            byte[] frame = r.frame();
            if (frame != null) return frame;
            sleep();
        }
        throw new AssertionError("no picture of what the camera sees");
    }

    private static Remote.Shot photo(Remote r) throws IOException {
        for (int i = 0; i < 400; i++) {
            List<Remote.Shot> shots = r.collect();
            if (!shots.isEmpty()) {
                assertEquals(1, shots.size());
                return shots.get(0);
            }
            r.frame();
            sleep();
        }
        throw new AssertionError("no photo");
    }

    private static void sleep() {
        try {
            Thread.sleep(10);
        } catch (InterruptedException e) {
            throw new AssertionError(e);
        }
    }

    private void use(PtpLink link, String name, String file) throws IOException {
        try (PtpCamera camera = new PtpCamera(link, folder)) {
            assertEquals(name, camera.name());
            assertTrue(camera.hasView());
            assertArrayEquals(FakeCamera.VIEW, view(camera));
            assertTrue("nothing was taken yet", camera.collect().isEmpty());
            for (int i = 0; i < 2; i++) {
                camera.shoot();
                // The same made-up photo twice; those on a card are fetched only once.
                if (i == 1) break;
                Remote.Shot shot = photo(camera);
                assertEquals(file, shot.name);
                assertArrayEquals(FakeCamera.PHOTO, Files.readAllBytes(shot.file.toPath()));
            }
            assertArrayEquals("the view comes back after a photo", FakeCamera.VIEW, view(camera));
        }
        assertTrue(folder.listFiles().length <= 2);
    }

    private PtpLink network(FakeCamera camera) throws IOException {
        ServerSocket server = camera.serve();
        return new PtpIp(SocketFactory.getDefault(), server.getInetAddress().getHostAddress(), server.getLocalPort(), new byte[16], "Điện thoại");
    }

    @Test
    public void canonOverCable() throws IOException {
        FakeCamera c = canon();
        use(new PtpUsb(c.cable(false)), "Canon EOS R6", "IMG_0042.JPG");
        assertEquals("the screen is given back", 1, (int) c.set.get(0xD1B0));
        assertFalse("photos stay on the card", c.set.containsKey(0xD11C));
        assertTrue(c.log.contains(0x1003));
    }

    @Test
    public void canonWithoutCardOverNetwork() throws IOException {
        FakeCamera c = canon();
        c.card = false;
        use(network(c), "Canon EOS R6", "IMG_0042.JPG");
        assertEquals(4, (int) c.set.get(0xD11C));
        assertTrue("the camera is told that the photo arrived", c.log.contains(0x9117));
    }

    @Test
    public void nikonOverCable() throws IOException {
        use(new PtpUsb(nikon().cable(false)), "NIKON D750", "DSC_0007.NEF");
    }

    @Test
    public void nikonWithoutCardOverNetwork() throws IOException {
        FakeCamera c = nikon();
        c.card = false;
        use(network(c), "NIKON D750", "DSC_0007.NEF");
        assertEquals(1, (int) c.set.get(0xD10B));
    }

    @Test
    public void sonyOverCable() throws IOException {
        FakeCamera c = sony();
        use(new PtpUsb(c.cable(false)), "Sony ILCE-6400", "DSC00012.ARW");
        assertEquals(0x11, (int) c.set.get(0xD222));
    }

    @Test
    public void fujiOverCable() throws IOException {
        use(new PtpUsb(fuji().cable(false)), "FUJIFILM X-T4", "DSCF0003.JPG");
    }

    @Test
    public void leftoversOfAnotherProgramAreSkipped() throws IOException {
        use(new PtpUsb(canon().cable(true)), "Canon EOS R6", "IMG_0042.JPG");
    }

    @Test
    public void whatCannotShootIsRefused() throws IOException {
        FakeCamera storage = new FakeCamera("Samsung", "Galaxy", 0x1001, 0x1009);
        try {
            new PtpCamera(new PtpUsb(storage.cable(false)), folder);
            fail();
        } catch (Remote.Refusal e) {
            assertTrue(e.getMessage().contains("Galaxy"));
        }
    }

    @Test
    public void unpluggedIsNoticed() throws IOException {
        PtpUsb.Pipe cable = canon().cable(false);
        boolean[] gone = {false};
        PtpCamera camera = new PtpCamera(new PtpUsb(new PtpUsb.Pipe() {
            public int read(byte[] to, int timeout) { return gone[0] ? -1 : cable.read(to, timeout); }
            public boolean write(byte[] data, int timeout) { return !gone[0] && cable.write(data, timeout); }
            public byte[] event() throws IOException { return cable.event(); }
            public void reset() {}
            public void close() {}
        }), folder);
        gone[0] = true;
        try {
            camera.collect();
            fail();
        } catch (Remote.Refusal e) {
            fail("this is no refusal");
        } catch (IOException expected) {
        }
        camera.close();
    }

    @Test
    public void phoneAsCamera() throws Exception {
        try (PhoneHost host = new PhoneHost("Pixel của Lan", "4821", 0, 0)) {
            Thread screen = new Thread(() -> {
                try {
                    for (boolean shot = false; ; ) {
                        PhoneHost.Wishes w = host.next(500);
                        if (w.shoot && shot) host.sendProblem("Camera đang bận.");
                        else if (w.shoot) {
                            host.sendPhoto("Chup_1.jpg", FakeCamera.PHOTO);
                            shot = true;
                        }
                        if (w.frame) host.sendFrame(FakeCamera.VIEW);
                    }
                } catch (IOException | InterruptedException ended) {
                }
            });
            screen.setDaemon(true);
            screen.start();
            PhoneRemote remote = new PhoneRemote(SocketFactory.getDefault(), "127.0.0.1", host.port(), "4821", "Máy của Nam", folder);
            assertEquals("Pixel của Lan", remote.name());
            assertArrayEquals(FakeCamera.VIEW, view(remote));
            remote.shoot();
            Remote.Shot shot = photo(remote);
            assertEquals("Chup_1.jpg", shot.name);
            assertArrayEquals(FakeCamera.PHOTO, Files.readAllBytes(shot.file.toPath()));
            remote.shoot();
            try {
                photo(remote);
                fail();
            } catch (Remote.Refusal e) {
                assertEquals("Camera đang bận.", e.getMessage());
            }
            assertArrayEquals(FakeCamera.VIEW, view(remote));
            remote.close();
            // It is free for the next phone.
            new PhoneRemote(SocketFactory.getDefault(), "127.0.0.1", host.port(), "4821", "B", folder).close();
        }
    }

    @Test
    public void codeCannotBeGuessed() throws Exception {
        try (PhoneHost host = new PhoneHost("A", "4821", 0, 0)) {
            for (int i = 0; i < 6; i++) {
                try {
                    // The right one at last, but too late.
                    new PhoneRemote(SocketFactory.getDefault(), "127.0.0.1", host.port(), i == 5 ? "4821" : "000" + i, "B", folder);
                    fail();
                } catch (Remote.Refusal expected) {
                }
            }
            assertTrue(host.next(1).locked);
        }
    }

    private static final class Web {
        final int port;
        int status;
        String kind, id;
        byte[] body;

        Web(PhoneHost host) {
            port = host.webPort();
        }

        String get(String path) throws IOException {
            HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + port + path).openConnection();
            c.setReadTimeout(8000);
            status = c.getResponseCode();
            kind = c.getHeaderField("X-Kind");
            id = c.getHeaderField("X-Id");
            ByteArrayOutputStream all = new ByteArrayOutputStream();
            InputStream in = status < 400 ? c.getInputStream() : c.getErrorStream();
            byte[] block = new byte[4096];
            for (int n; in != null && (n = in.read(block)) >= 0; ) all.write(block, 0, n);
            body = all.toByteArray();
            return new String(body, "UTF-8");
        }

        String enter(String code) throws IOException {
            String hello = get("/hello");
            assertTrue(hello.startsWith(PhoneHost.MARK));
            String nonce = hello.substring(10, 42);
            byte[] raw = new java.math.BigInteger("1" + nonce, 16).toByteArray();
            byte[] proof = PhoneHost.proof(code.getBytes("UTF-8"), java.util.Arrays.copyOfRange(raw, raw.length - 16, raw.length));
            return get("/enter?name=Chrome&nonce=" + nonce + "&proof=" + WebHost.hex(proof));
        }
    }

    @Test
    public void computerAsRemote() throws Exception {
        try (PhoneHost host = new PhoneHost("Pixel của Lan", "4821", 0, 0)) {
            Web web = new Web(host);
            assertTrue(web.get("/hello").endsWith("Pixel của Lan"));
            web.get("/shoot?token=guess");
            assertEquals(410, web.status);
            web.enter("0000");
            assertEquals(403, web.status);
            String token = web.enter("4821");
            assertEquals(200, web.status);
            assertEquals("Chrome", host.next(1).guest);
            // Nobody else gets in meanwhile.
            new Web(host).enter("4821");
            Web late = new Web(host);
            late.enter("4821");
            assertEquals(409, late.status);
            try {
                new PhoneRemote(SocketFactory.getDefault(), "127.0.0.1", host.port(), "4821", "B", folder);
                fail();
            } catch (Remote.Refusal e) {
                assertTrue(e.getMessage().contains("máy khác"));
            }
            web.get("/shoot?token=" + token);
            assertTrue(host.next(1).shoot);

            boolean[] sent = {false};
            Thread screen = new Thread(() -> {
                try {
                    while (!host.next(500).frame) ;
                    host.sendFrame(FakeCamera.VIEW);
                    host.sendPhoto("Chup_1.jpg", FakeCamera.PHOTO);
                    sent[0] = true;
                } catch (IOException | InterruptedException e) {
                    e.printStackTrace();
                }
            });
            screen.start();
            web.get("/next?token=" + token);
            assertEquals("" + PhoneHost.FRAME, web.kind);
            assertArrayEquals(FakeCamera.VIEW, web.body);
            for (int i = 0; i < 2; i++) {
                // Until it has said so, it gets the photo again.
                web.get("/next?token=" + token);
                assertEquals("" + PhoneHost.PHOTO, web.kind);
                assertArrayEquals(FakeCamera.PHOTO, web.body);
                assertFalse(sent[0]);
            }
            web.get("/next?token=" + token + "&got=" + web.id);
            assertEquals(204, web.status);
            screen.join(1000);
            assertTrue(sent[0]);

            web.get("/leave?token=" + token);
            assertNull(host.next(1).guest);
            try {
                host.sendPhoto("Chup_2.jpg", FakeCamera.PHOTO);
                fail();
            } catch (IOException expected) {
            }
            web.get("/next?token=" + token);
            assertEquals(410, web.status);
        }
    }

    @Test
    public void codeCannotBeGuessedFromAPage() throws Exception {
        try (PhoneHost host = new PhoneHost("A", "4821", 0, 0)) {
            Web web = new Web(host);
            for (int i = 0; i < 5; i++) web.enter("000" + i);
            web.enter("4821");
            assertEquals(403, web.status);
            assertTrue(host.next(1).locked);
        }
    }

    @Test
    public void everyoneOnTheNetworkIsFound() throws Exception {
        try (PhoneHost host = new PhoneHost("Điện thoại B", "1", 0, 0);
                ServerSocket camera = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.5"))) {
            Finder.Net net = new Finder.Net((Inet4Address) InetAddress.getByName("127.0.0.1"), SocketFactory.getDefault());
            List<Finder.Found> found = Finder.look(Collections.singletonList(net), Collections.emptySet(), camera.getLocalPort(), host.port());
            assertTrue(found.stream().anyMatch((f) -> f.phone && f.name.equals("Điện thoại B")));
            assertTrue(found.stream().anyMatch((f) -> !f.phone && f.address.equals("127.0.0.5")));
            assertEquals(1, found.stream().filter((f) -> !f.phone).count());
            found = Finder.look(Collections.singletonList(net), Collections.singleton("127.0.0.5"), camera.getLocalPort(), host.port());
            assertTrue(found.stream().allMatch((f) -> f.phone));
        }
    }
}
