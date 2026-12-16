package org.moqui.models;

import android.app.job.*;
import android.content.*;
import android.os.*;
import java.io.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

/** One durable, unmetered download job per installation. */
public final class ModelJob extends JobService {
    private static final int ID = 71045;
    private static final ExecutorService IO = Executors.newSingleThreadExecutor();
    private static volatile ModelStore store;
    private static volatile Runnable installed;
    private AtomicBoolean stopped;

    public static void onInstalled(Runnable listener) { installed = listener; }

    private static synchronized ModelStore open(Context c) throws IOException {
        if (store == null) store = new ModelStore(new File(c.getNoBackupFilesDir(), "models-v1"),
                c.getAssets().open("models.txt"));
        return store;
    }

    public static boolean ready(String prefix) {
        ModelStore current = store;
        return current != null && current.ready(prefix);
    }

    public static String status(String prefix) {
        ModelStore current = store;
        if (current == null) return "Preparing offline files…";
        long saved = 0, total = 0;
        for (ModelStore.Entry entry : current.models) {
            if (!entry.path.startsWith(prefix)) continue;
            total += entry.size;
            saved += entry.ready() ? entry.size : new File(entry.file.getPath() + ".part").length();
        }
        if (current.ready(prefix)) return "Ready offline";
        if (current.root.exists() && current.root.getUsableSpace() < total - saved + 16777216L)
            return "Free storage to finish setup";
        if (saved >= total) return "Checking downloads…";
        return (saved / 1000000) + " of " + ((total + 999999) / 1000000) + " MB · Automatic on unmetered Wi-Fi";
    }

    public static String path(String name) { return new File(store.root, name).getAbsolutePath(); }

    public static synchronized String tokens(Context context) throws IOException {
        File file = new File(store.root, "voice/tokens.txt");
        if (!file.exists()) {
            File tmp = new File(store.root, "voice/tokens.tmp");
            try (InputStream in = context.getAssets().open("voice/tokens.txt");
                 OutputStream out = new FileOutputStream(tmp)) {
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) != -1;) out.write(buf, 0, n);
            }
            if (!tmp.renameTo(file)) throw new IOException("Cannot install vocabulary");
        }
        return file.getAbsolutePath();
    }

    public static void schedule(Context context) {
        Context app = context.getApplicationContext();
        IO.execute(() -> {
            try {
                if (!app.getSystemService(UserManager.class).isUserUnlocked()) return;
                ModelStore current = open(app);
                if (current.ready("")) return;
                JobScheduler scheduler = app.getSystemService(JobScheduler.class);
                if (scheduler.getPendingJob(ID) == null) {
                    scheduler.schedule(new JobInfo.Builder(ID, new ComponentName(app, ModelJob.class))
                            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED)
                            .setPersisted(true).build());
                }
            } catch (IOException | RuntimeException e) { android.util.Log.w("Models", "Cannot queue model setup", e); }
        });
    }

    @Override public boolean onStartJob(JobParameters params) {
        AtomicBoolean cancel = new AtomicBoolean();
        stopped = cancel;
        IO.execute(() -> {
            boolean retry = false;
            try {
                ModelStore current = open(this);
                for (ModelStore.Entry entry : current.models) {
                    if (cancel.get()) return;
                    if (entry.ready()) continue;
                    try {
                        current.install(entry, cancel);
                        Runnable callback = installed;
                        if (callback != null) callback.run();
                    } catch (IOException e) {
                        retry = true;
                        android.util.Log.w("Models", "Will retry " + entry.path, e);
                    }
                }
            } catch (IOException | RuntimeException e) {
                retry = true;
                android.util.Log.w("Models", "Setup interrupted", e);
            }
            final boolean again = retry;
            new Handler(Looper.getMainLooper()).post(() -> {
                if (!cancel.get()) jobFinished(params, again);
            });
        });
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        stopped.set(true);
        return true;
    }
}
