package com.editphoto.app.tether;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.net.SocketFactory;

/** Looks for cameras and phones by knocking on every door of the local network. */
final class Finder {
    private static final int KNOCK = 450;

    static final class Found {
        final boolean phone;
        final String address, name;

        Found(boolean phone, String address, String name) {
            this.phone = phone;
            this.address = address;
            this.name = name;
        }
    }

    /** A network this phone is on, and how to reach it rather than the mobile one. */
    static final class Net {
        final Inet4Address own;
        final SocketFactory sockets;

        Net(Inet4Address own, SocketFactory sockets) {
            this.own = own;
            this.sockets = sockets;
        }

        /** Whether an address is among the 256 neighbours of this phone there. */
        boolean near(String address) {
            return address.startsWith(prefix());
        }

        String prefix() {
            String s = own.getHostAddress();
            return s.substring(0, s.lastIndexOf('.') + 1);
        }
    }

    /** Cameras already known are left alone: some take every knock for a visitor. */
    static List<Found> look(List<Net> nets, Set<String> known, int cameraPort, int phonePort) throws InterruptedException {
        List<Found> found = Collections.synchronizedList(new ArrayList<>());
        ExecutorService pool = Executors.newFixedThreadPool(64);
        for (Net net : nets) {
            for (int i = 1; i < 255; i++) {
                String address = net.prefix() + i;
                if (address.equals(net.own.getHostAddress())) continue;
                if (!known.contains(address)) {
                    pool.execute(() -> {
                        if (knock(net.sockets, address, cameraPort, false) != null) found.add(new Found(false, address, ""));
                    });
                }
                pool.execute(() -> {
                    String name = knock(net.sockets, address, phonePort, true);
                    if (name != null) found.add(new Found(true, address, name));
                });
            }
        }
        pool.shutdown();
        if (!pool.awaitTermination(15, TimeUnit.SECONDS)) pool.shutdownNow();
        synchronized (found) {
            return new ArrayList<>(found);
        }
    }

    /** Asks one address, for networks too large or too closed to look around in. */
    static List<Found> ask(SocketFactory sockets, String address, int cameraPort, int phonePort) {
        List<Found> found = new ArrayList<>();
        String name = knock(sockets, address, phonePort, true);
        if (name != null) found.add(new Found(true, address, name));
        else if (knock(sockets, address, cameraPort, false) != null) found.add(new Found(false, address, ""));
        return found;
    }

    private static String knock(SocketFactory sockets, String address, int port, boolean phone) {
        try (Socket socket = sockets.createSocket()) {
            socket.connect(new InetSocketAddress(InetAddress.getByName(address), port), KNOCK);
            return phone ? PhoneRemote.nameOf(socket) : "";
        } catch (Exception e) {
            return null;
        }
    }

    private Finder() {}
}
