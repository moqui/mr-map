package org.moqui.models;

import com.sun.net.httpserver.HttpServer;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.concurrent.atomic.*;

/** Run on the host JDK. The fixture serves no external traffic. */
public class ModelStoreTest {
    static void check(boolean value) { if (!value) throw new AssertionError(); }
    static void mustFail(ModelStore store, ModelStore.Entry file) throws Exception {
        try { store.install(file, new AtomicBoolean()); throw new AssertionError("Accepted bad response"); }
        catch (IOException expected) { check(!file.file.exists()); }
    }
    public static void main(String[] args) throws Exception {
        File root = Files.createTempDirectory("models").toFile();
        byte[] expected = "verified-model".getBytes("UTF-8");
        File reference = new File(root, "ref");
        Files.write(reference.toPath(), expected);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        AtomicInteger count = new AtomicInteger();
        AtomicReference<String> range = new AtomicReference<>();
        server.createContext("/voice-test", request -> {
            int round = count.incrementAndGet();
            range.set(request.getRequestHeaders().getFirst("Range"));
            byte[] data = expected.clone();
            if (round == 1) data[0] = 0;
            int start = round == 3 ? 5 : 0;
            if (start > 0) request.getResponseHeaders().set("Content-Range","bytes 5-13/14");
            int length = (round == 2 ? 5 : data.length) - start;
            request.sendResponseHeaders(start > 0 ? 206 : 200, length);
            try (OutputStream out = request.getResponseBody()) { out.write(data, start, length); }
        });
        String manifest = "http://127.0.0.1:" + server.getAddress().getPort() + "/\n"
                + ModelStore.digest(reference) + " 14 voice/test\n";
        server.start();
        try {
            ModelStore store = new ModelStore(root, new ByteArrayInputStream(manifest.getBytes("UTF-8")));
            ModelStore.Entry file = store.models.get(0);
            File partial = new File(root, "voice/test.part");
            check(!store.ready("voice/"));
            mustFail(store,file);
            check(!partial.exists());
            mustFail(store,file);
            check(partial.length()==5);
            store.install(file,new AtomicBoolean());
            check("bytes=5-".equals(range.get()));
            check(store.ready("voice/") && !partial.exists());
            check(file.file.delete());
            Files.write(partial.toPath(), new byte[]{1,2,3});
            store.install(file,new AtomicBoolean());
            check("bytes=3-".equals(range.get()) && file.sha.equals(ModelStore.digest(file.file)));
        } finally { server.stop(0); }
        ModelStore offline = new ModelStore(root, new ByteArrayInputStream(manifest.getBytes("UTF-8")));
        check(offline.ready("voice/"));
        offline.install(offline.models.get(0),new AtomicBoolean());
        check(count.get()==4);
        System.out.println("PASS checksum, interruption, resume, full response, offline restart");
    }
}
