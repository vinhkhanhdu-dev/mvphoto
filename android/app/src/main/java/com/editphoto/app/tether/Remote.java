package com.editphoto.app.tether;

import java.io.Closeable;
import java.io.File;
import java.io.IOException;
import java.util.List;

/**
 * Something this phone can take pictures with: a camera on a cable or on the network, or
 * another phone running this app. Used from one thread only. An IOException means the
 * connection is gone, except for {@link Refusal}.
 */
interface Remote extends Closeable {
    String name();

    /** Whether it can show what it sees. */
    boolean hasView();

    /** The next picture of what it sees, as a JPEG, or null if there is none just now. */
    byte[] frame() throws IOException;

    /** Presses the shutter. The photo turns up in {@link #collect} once it has been made. */
    void shoot() throws IOException;

    /** Fetches the photos taken since the last call, whoever pressed the button. */
    List<Shot> collect() throws IOException;

    /** Turns to the other lens, where there is one. */
    default void flip() throws IOException {}

    @Override
    void close();

    final class Shot {
        final File file;
        final String name;

        Shot(File file, String name) {
            this.file = file;
            this.name = name;
        }
    }

    /** It answered, but said no. The connection itself is fine. */
    final class Refusal extends IOException {
        Refusal(String message) {
            super(message);
        }
    }
}
