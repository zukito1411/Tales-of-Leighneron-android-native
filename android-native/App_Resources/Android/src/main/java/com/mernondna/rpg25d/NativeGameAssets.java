package com.mernondna.rpg25d;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.system.Os;
import android.system.StructStat;
import org.json.JSONObject;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** NativeScript uses verified files by path, with the original asset names. */
public final class NativeGameAssets {
    public interface Listener {
        void progress(long done, long total, String message);
        void complete(String status);
        void failed(String message);
    }

    public interface ImageListener {
        void complete(Bitmap bitmap);
    }

    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final ExecutorService imageWorkers = Executors.newFixedThreadPool(2);
    private final File cacheDirectory;
    private final File manifestFile;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private AssetPackStore store;
    private JSONObject files;
    private File gameDirectory;

    public NativeGameAssets(Context context, String manifestPath) {
        cacheDirectory = context.getNoBackupFilesDir();
        manifestFile = new File(manifestPath);
    }

    public void status(Listener listener) {
        run(listener, false);
    }

    public void prepare(Listener listener) {
        run(listener, true);
    }

    public static final class SpritePixels {
        public final int width;
        public final int height;
        public final java.nio.ByteBuffer rgba;

        private SpritePixels(Bitmap bitmap) {
            width = bitmap.getWidth();
            height = bitmap.getHeight();
            rgba = java.nio.ByteBuffer.allocateDirect(Math.multiplyExact(Math.multiplyExact(width, height), 4));
            java.nio.IntBuffer output = rgba.order(java.nio.ByteOrder.BIG_ENDIAN).asIntBuffer();
            int[] row = new int[width];
            for (int y = 0; y < height; y++) {
                bitmap.getPixels(row, 0, width, 0, y, width, 1);
                for (int x = 0; x < width; x++) row[x] = Integer.rotateLeft(row[x], 8);
                output.put(row);
            }
        }
    }

    /** Sprite segmentation needs straight RGBA at the authored pixel dimensions. */
    public static SpritePixels readSpritePixels(String path) throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inScaled = false;
        options.inPremultiplied = false;
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        Bitmap bitmap = BitmapFactory.decodeFile(path, options);
        if (bitmap == null) throw new IOException("Could not decode sprite sheet: " + path);
        try {
            return new SpritePixels(bitmap);
        } finally {
            bitmap.recycle();
        }
    }

    public static void decodeImage(String path, ImageListener listener) {
        imageWorkers.execute(() -> {
            Bitmap bitmap;
            try {
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inScaled = false;
                bitmap = BitmapFactory.decodeFile(path, options);
            } catch (RuntimeException | OutOfMemoryError error) {
                bitmap = null;
            }
            Bitmap decoded = bitmap;
            main.post(() -> {
                try {
                    listener.complete(decoded);
                } finally {
                    // The synchronous canvas upload copies the bitmap's pixels.
                    if (decoded != null) decoded.recycle();
                }
            });
        });
    }

    private void run(Listener listener, boolean install) {
        worker.execute(() -> {
            try {
                open();
                if (install) {
                    store.install((done, total, message) ->
                            main.post(() -> listener.progress(done, total, message)));
                }
                JSONObject current = store.status();
                if (current.getBoolean("ready")) {
                    linkFiles();
                    current.put("root", gameDirectory.getAbsolutePath());
                }
                String status = current.toString();
                main.post(() -> listener.complete(status));
            } catch (Exception error) {
                String message = error.getMessage();
                main.post(() -> listener.failed(message == null ? "Could not open game files." : message));
            }
        });
    }

    private void open() throws Exception {
        if (store != null) return;
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[16384];
        try (InputStream input = new FileInputStream(manifestFile)) {
            for (int count; (count = input.read(buffer)) != -1;) out.write(buffer, 0, count);
        }
        byte[] contents = out.toByteArray();
        JSONObject manifest = new JSONObject(new String(contents, StandardCharsets.UTF_8));
        StringBuilder version = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(contents)) {
            version.append(String.format(Locale.ROOT, "%02x", value & 255));
        }
        gameDirectory = new File(cacheDirectory, "game-files-v1-" + version);
        files = manifest.getJSONObject("files");
        AssetPackStore opened = new AssetPackStore(new File(cacheDirectory, "game-assets-v1"), manifest);
        opened.verifyCachedFiles();
        store = opened;
    }

    private void linkFiles() throws Exception {
        for (Iterator<String> paths = files.keys(); paths.hasNext();) {
            String path = paths.next();
            File original = store.file(path);
            if (original == null) throw new IOException("Missing game file: " + path);
            File target = new File(gameDirectory, path);
            if (target.isFile()) {
                StructStat installed = Os.stat(target.getAbsolutePath());
                StructStat verified = Os.stat(original.getAbsolutePath());
                if (installed.st_dev == verified.st_dev && installed.st_ino == verified.st_ino) continue;
            }
            File parent = target.getParentFile();
            if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("Could not open game file directory");
            File temporary = new File(parent, target.getName() + ".part");
            // An interrupted install can leave a symbolic link with a missing target.
            temporary.delete();
            try {
                // Android permits symbolic links within app storage. Preserve the original
                // PNG, WebP, and audio paths without duplicating the verified cache.
                Os.symlink(original.getAbsolutePath(), temporary.getAbsolutePath());
                Os.rename(temporary.getAbsolutePath(), target.getAbsolutePath());
            } finally {
                temporary.delete();
            }
        }
    }
}
