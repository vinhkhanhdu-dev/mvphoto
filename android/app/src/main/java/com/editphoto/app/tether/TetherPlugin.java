package com.editphoto.app.tether;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.hardware.usb.UsbRequest;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.WindowManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketException;
import java.nio.ByteBuffer;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.SocketFactory;

/** Lets the page take pictures with a camera on a cable or the network, or with another phone. */
@CapacitorPlugin(name = "Tether", permissions = @Permission(alias = "network", strings = "android.permission.ACCESS_LOCAL_NETWORK"))
public class TetherPlugin extends Plugin {
    private static final String TAG = "Tether";
    private static final String USB_ANSWER = "com.editphoto.app.USB_ANSWER";
    /** The network of the mobile operator is not one to look around in. */
    private static final String NOT_LOCAL = "^(rmnet|ccmni|pdp|tun|ppp|v4-|clat|dummy|ipsec).*";

    /** Everything said to the camera is said from this one thread. */
    private final ScheduledExecutorService camera = Executors.newSingleThreadScheduledExecutor();
    private final ScheduledExecutorService other = Executors.newSingleThreadScheduledExecutor();
    private final ScheduledExecutorService sender = Executors.newSingleThreadScheduledExecutor();
    private final AtomicInteger session = new AtomicInteger();
    private final List<Socket> sockets = Collections.synchronizedList(new ArrayList<>());
    private Remote remote;
    private volatile PhoneHost host;
    private File folder;

    @Override
    public void load() {
        folder = new File(getContext().getCacheDir(), "tether");
        folder.mkdirs();
        File[] left = folder.listFiles();
        if (left != null) for (File f : left) f.delete();
    }

    @Override
    protected void handleOnDestroy() {
        end();
        stopHost();
    }

    private void awake(boolean on) {
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    private String ownName() {
        String name = Settings.Global.getString(getContext().getContentResolver(), Settings.Global.DEVICE_NAME);
        return name == null || name.trim().isEmpty() ? Build.MODEL : name.trim();
    }

    /** Cameras remember whom they have let in by this number. */
    private byte[] guid() {
        SharedPreferences store = getContext().getSharedPreferences("tether", Context.MODE_PRIVATE);
        String kept = store.getString("guid", null);
        if (kept != null) return Base64.decode(kept, Base64.DEFAULT);
        byte[] guid = new byte[16];
        new SecureRandom().nextBytes(guid);
        store.edit().putString("guid", Base64.encodeToString(guid, Base64.NO_WRAP)).apply();
        return guid;
    }

    // ---------------------------------------------------------------- finding

    private boolean mayUseNetwork() {
        return Build.VERSION.SDK_INT < 37 || getPermissionState("network") == PermissionState.GRANTED;
    }

    /** Android 17 asks before an app may talk to others on the same Wi-Fi. */
    @PluginMethod
    public void prepare(PluginCall call) {
        if (mayUseNetwork()) prepared(call);
        else requestPermissionForAlias("network", call, "prepared");
    }

    @PermissionCallback
    private void prepared(PluginCall call) {
        call.resolve(new JSObject().put("network", mayUseNetwork()));
    }

    private List<Finder.Net> nets() {
        List<Finder.Net> nets = new ArrayList<>();
        ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback() || ni.isPointToPoint() || ni.getName().matches(NOT_LOCAL)) continue;
                // A camera's own Wi-Fi has no internet, and Android would rather send everything elsewhere.
                SocketFactory factory = SocketFactory.getDefault();
                for (Network network : manager.getAllNetworks()) {
                    LinkProperties properties = manager.getLinkProperties(network);
                    if (properties != null && ni.getName().equals(properties.getInterfaceName())) factory = network.getSocketFactory();
                }
                for (InetAddress a : Collections.list(ni.getInetAddresses()))
                    if (a instanceof Inet4Address) nets.add(new Finder.Net((Inet4Address) a, factory));
            }
        } catch (SocketException e) {
            Log.w(TAG, e);
        }
        return nets;
    }

    private static UsbInterface photoInterface(UsbDevice device) {
        for (int i = 0; i < device.getInterfaceCount(); i++)
            if (device.getInterface(i).getInterfaceClass() == UsbConstants.USB_CLASS_STILL_IMAGE) return device.getInterface(i);
        return null;
    }

    @PluginMethod
    public void find(PluginCall call) {
        Set<String> known = new HashSet<>();
        JSArray given = call.getArray("known", new JSArray());
        for (int i = 0; i < given.length(); i++) known.add(given.optString(i));
        String address = call.getString("address");
        other.execute(() -> {
            JSArray list = new JSArray();
            UsbManager usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
            if (usb != null && address == null) {
                for (UsbDevice d : usb.getDeviceList().values()) {
                    if (photoInterface(d) == null) continue;
                    String make = d.getManufacturerName(), model = d.getProductName();
                    list.put(device("usb", d.getDeviceName(), model != null ? model : make != null ? make : ""));
                }
            }
            try {
                if (mayUseNetwork()) {
                    List<Finder.Found> found = address != null
                            ? Finder.ask(factoryFor(address), address, PtpIp.PORT, PhoneHost.PORT)
                            : Finder.look(nets(), known, PtpIp.PORT, PhoneHost.PORT);
                    for (Finder.Found f : found) list.put(device(f.phone ? "phone" : "wifi", f.address, f.name));
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            call.resolve(new JSObject().put("devices", list));
        });
    }

    private static JSObject device(String kind, String address, String name) {
        return new JSObject().put("kind", kind).put("address", address).put("name", name);
    }

    private SocketFactory factoryFor(String address) {
        for (Finder.Net net : nets()) if (net.near(address)) return net.sockets;
        return SocketFactory.getDefault();
    }

    // ---------------------------------------------------------------- the camera

    private interface Opening {
        Remote open() throws IOException;
    }

    @PluginMethod
    public void open(PluginCall call) {
        String kind = call.getString("kind", ""), address = call.getString("address", ""), code = call.getString("code", "");
        if ("usb".equals(kind)) {
            openUsb(call, address);
            return;
        }
        SocketFactory tracked = new Tracked(factoryFor(address));
        if ("phone".equals(kind)) open(call, () -> new PhoneRemote(tracked, address, PhoneHost.PORT, code, ownName(), folder));
        else open(call, () -> camera(new PtpIp(tracked, address, PtpIp.PORT, guid(), ownName())));
    }

    private Remote camera(PtpLink link) throws IOException {
        try {
            return new PtpCamera(link, folder);
        } catch (IOException | RuntimeException e) {
            link.close();
            throw e;
        }
    }

    private void open(PluginCall call, Opening opening) {
        int mine = session.incrementAndGet();
        camera.execute(() -> {
            drop();
            try {
                Remote opened = opening.open();
                if (session.get() != mine) {
                    opened.close();
                    call.reject("Đã hủy", "CANCELLED");
                    return;
                }
                remote = opened;
                awake(true);
                call.resolve(new JSObject().put("name", opened.name()).put("view", opened.hasView()));
            } catch (IOException | RuntimeException e) {
                Log.w(TAG, e);
                if (session.get() != mine) call.reject("Đã hủy", "CANCELLED");
                else if (e instanceof Remote.Refusal) call.reject(e.getMessage(), "REFUSED");
                else call.reject("Không kết nối được. Tắt bật lại máy ảnh rồi thử lại.", "FAILED");
            }
        });
    }

    private void openUsb(PluginCall call, String path) {
        UsbManager usb = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);
        UsbDevice device = usb.getDeviceList().get(path);
        if (device == null) {
            call.reject("Máy ảnh đã bị rút cáp.", "FAILED");
            return;
        }
        if (usb.hasPermission(device)) {
            open(call, () -> camera(new PtpUsb(new Cable(usb, device))));
            return;
        }
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                context.unregisterReceiver(this);
                if (usb.hasPermission(device)) open(call, () -> camera(new PtpUsb(new Cable(usb, device))));
                else call.reject("Bạn cần cho phép EditPhoto dùng máy ảnh này.", "REFUSED");
            }
        };
        ContextCompat.registerReceiver(getContext(), receiver, new IntentFilter(USB_ANSWER), ContextCompat.RECEIVER_NOT_EXPORTED);
        Intent answer = new Intent(USB_ANSWER).setPackage(getContext().getPackageName());
        // The system writes its answer into it, so it has to be changeable.
        int flags = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        usb.requestPermission(device, PendingIntent.getBroadcast(getContext(), 0, answer, flags));
    }

    /** What there is to see just now, and the photos that came in since the last time. */
    @PluginMethod
    public void next(PluginCall call) {
        camera.execute(() -> {
            if (remote == null) {
                call.reject("Chưa kết nối", "LOST");
                return;
            }
            JSObject result = new JSObject();
            try {
                JSArray photos = new JSArray();
                try {
                    for (Remote.Shot s : remote.collect())
                        photos.put(new JSObject().put("path", s.file.getAbsolutePath()).put("name", s.name));
                } catch (Remote.Refusal e) {
                    result.put("problem", e.getMessage());
                }
                result.put("photos", photos);
                try {
                    byte[] frame = remote.frame();
                    if (frame != null) result.put("frame", Base64.encodeToString(frame, Base64.NO_WRAP));
                    else if (photos.length() == 0) Thread.sleep(40);
                } catch (IOException e) {
                    // Photos already fetched still go to the page; the next call finds the line dead.
                    if (photos.length() == 0) throw e;
                }
                result.put("view", remote.hasView());
                call.resolve(result);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.reject("Đã hủy", "CANCELLED");
            } catch (IOException | RuntimeException e) {
                lost(call, e);
            }
        });
    }

    private void lost(PluginCall call, Exception e) {
        Log.w(TAG, e);
        drop();
        call.reject("Mất kết nối với máy ảnh.", "LOST");
    }

    @PluginMethod
    public void shoot(PluginCall call) {
        tell(call, () -> remote.shoot());
    }

    @PluginMethod
    public void flip(PluginCall call) {
        tell(call, () -> remote.flip());
    }

    private interface Order {
        void give() throws IOException;
    }

    private void tell(PluginCall call, Order order) {
        camera.execute(() -> {
            if (remote == null) {
                call.reject("Chưa kết nối", "LOST");
                return;
            }
            try {
                order.give();
                call.resolve();
            } catch (Remote.Refusal e) {
                call.reject(e.getMessage(), "REFUSED");
            } catch (IOException | RuntimeException e) {
                lost(call, e);
            }
        });
    }

    /** The page has read this photo; only files made here can be removed. */
    @PluginMethod
    public void forget(PluginCall call) {
        File file = new File(call.getString("path", ""));
        if (folder.equals(file.getParentFile())) file.delete();
        call.resolve();
    }

    @PluginMethod
    public void close(PluginCall call) {
        end();
        call.resolve();
    }

    private void end() {
        session.incrementAndGet();
        List<Socket> open;
        synchronized (sockets) {
            open = new ArrayList<>(sockets);
        }
        camera.execute(() -> {
            drop();
            awake(false);
        });
        // If it is still waiting for an answer that does not come, it is cut off.
        other.schedule(() -> {
            for (Socket s : open) {
                try {
                    s.close();
                } catch (IOException ignored) {
                }
            }
        }, 1500, TimeUnit.MILLISECONDS);
    }

    private void drop() {
        if (remote != null) remote.close();
        remote = null;
        sockets.removeIf(Socket::isClosed);
    }

    /** Remembers the sockets it makes, so that a connection being made can be called off. */
    private final class Tracked extends SocketFactory {
        private final SocketFactory from;

        Tracked(SocketFactory from) {
            this.from = from;
        }

        @Override
        public Socket createSocket() throws IOException {
            Socket socket = from.createSocket();
            sockets.add(socket);
            return socket;
        }

        @Override
        public Socket createSocket(String host, int port) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Socket createSocket(String host, int port, InetAddress local, int localPort) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Socket createSocket(InetAddress host, int port) {
            throw new UnsupportedOperationException();
        }

        @Override
        public Socket createSocket(InetAddress address, int port, InetAddress local, int localPort) {
            throw new UnsupportedOperationException();
        }
    }

    /** The USB cable as Android hands it out. */
    private static final class Cable implements PtpUsb.Pipe {
        private final UsbDeviceConnection connection;
        private final UsbInterface photos;
        private final UsbEndpoint in, out;
        private UsbRequest listening;
        private ByteBuffer heard;

        Cable(UsbManager usb, UsbDevice device) throws IOException {
            photos = photoInterface(device);
            connection = photos == null ? null : usb.openDevice(device);
            if (connection == null) throw new IOException("The camera cannot be opened");
            UsbEndpoint in = null, out = null, events = null;
            for (int i = 0; i < photos.getEndpointCount(); i++) {
                UsbEndpoint e = photos.getEndpoint(i);
                if (e.getType() == UsbConstants.USB_ENDPOINT_XFER_INT) events = e;
                else if (e.getDirection() == UsbConstants.USB_DIR_IN) in = e;
                else out = e;
            }
            this.in = in;
            this.out = out;
            // Taken over from the phone's own gallery, which likes to open cameras too.
            if (in == null || out == null || !connection.claimInterface(photos, true)) {
                connection.close();
                throw new IOException("The camera is in use");
            }
            if (events != null) {
                listening = new UsbRequest();
                heard = ByteBuffer.allocate(Math.max(64, events.getMaxPacketSize()));
                if (!listening.initialize(connection, events) || !listening.queue(heard)) listening = null;
            }
        }

        @Override
        public int read(byte[] to, int timeout) {
            return connection.bulkTransfer(in, to, BLOCK, timeout);
        }

        @Override
        public boolean write(byte[] data, int timeout) {
            if (connection.bulkTransfer(out, data, data.length, timeout) != data.length) return false;
            // A whole number of packets needs an empty one to say that this was all.
            if (data.length % out.getMaxPacketSize() == 0) connection.bulkTransfer(out, data, 0, timeout);
            return true;
        }

        @Override
        public byte[] event() {
            if (listening == null) return null;
            try {
                UsbRequest done = connection.requestWait(1);
                if (done != listening) return null;
            } catch (TimeoutException e) {
                return null;
            }
            byte[] packet = new byte[heard.position()];
            heard.flip();
            heard.get(packet);
            heard.clear();
            if (!listening.queue(heard)) listening = null;
            return packet;
        }

        @Override
        public void reset() {
            connection.controlTransfer(0x21, 0x66, 0, photos.getId(), null, 0, 1000);
            connection.controlTransfer(0x02, 0x01, 0, in.getAddress(), null, 0, 1000);
            connection.controlTransfer(0x02, 0x01, 0, out.getAddress(), null, 0, 1000);
            byte[] old = new byte[BLOCK];
            for (int i = 0; i < 50 && connection.bulkTransfer(in, old, BLOCK, 100) > 0; i++) ;
        }

        @Override
        public void close() {
            if (listening != null) {
                listening.cancel();
                listening.close();
            }
            connection.releaseInterface(photos);
            connection.close();
        }
    }

    // ---------------------------------------------------------------- this phone as the camera

    @PluginMethod
    public void startHost(PluginCall call) {
        String code = call.getString("code", "");
        if (code.length() < 4) {
            call.reject("Thiếu mã");
            return;
        }
        other.execute(() -> {
            stopHost();
            try {
                host = new PhoneHost(ownName(), code, PhoneHost.PORT, WebHost.PORT);
            } catch (IOException e) {
                Log.w(TAG, e);
                call.reject("Không mở được kết nối trên máy này. Khởi động lại app rồi thử lại.", "FAILED");
                return;
            }
            awake(true);
            JSArray addresses = new JSArray();
            for (Finder.Net net : nets()) addresses.put(net.own.getHostAddress());
            call.resolve(new JSObject().put("name", ownName()).put("addresses", addresses));
        });
    }

    /** What the other phone wants; waits a moment if it wants nothing. */
    @PluginMethod
    public void hostNext(PluginCall call) {
        sender.execute(() -> {
            PhoneHost now = host;
            if (now == null) {
                call.reject("Đã dừng", "LOST");
                return;
            }
            try {
                PhoneHost.Wishes w = now.next(500);
                JSObject result = new JSObject().put("frame", w.frame).put("shoot", w.shoot).put("flip", w.flip).put("locked", w.locked);
                if (w.guest != null) result.put("guest", w.guest);
                call.resolve(result);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.reject("Đã dừng", "LOST");
            }
        });
    }

    /** Sends a picture of what this phone sees, a finished photo, or the reason there is none. */
    @PluginMethod
    public void hostSend(PluginCall call) {
        String data = call.getString("data"), name = call.getString("name"), problem = call.getString("problem");
        sender.execute(() -> {
            PhoneHost now = host;
            try {
                if (now == null) throw new IOException("Stopped");
                if (problem != null) now.sendProblem(problem);
                else if (name != null) now.sendPhoto(name, Base64.decode(data, Base64.DEFAULT));
                else now.sendFrame(Base64.decode(data, Base64.DEFAULT));
                call.resolve();
            } catch (IOException | RuntimeException e) {
                call.reject("Máy kia đã ngắt kết nối.", "LOST");
            }
        });
    }

    @PluginMethod
    public void stopHost(PluginCall call) {
        stopHost();
        call.resolve();
    }

    private void stopHost() {
        PhoneHost now = host;
        host = null;
        if (now == null) return;
        now.close();
        awake(false);
    }
}
