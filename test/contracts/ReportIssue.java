// hemp: mr-map:scenario/ReportIssue
// Logic contract of the issue editor's send step (IssueReport.send in android-release/framework.patch), on the
// host JVM against a local HTTPS issue service. The dialog, its "Sending…" state and the toast need a device.
package org.moqui.mobile;

import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import org.json.JSONObject;

public final class ReportIssue {
    // The answer the service gives to the next request, and every packet it received.
    static volatile String answer = "";
    static final List<JSONObject> received = new ArrayList<>();
    static int failures = 0;

    interface Step { void run() throws Exception; }

    static void step(String title, Step body) {
        try { body.run(); System.out.println("PASSED " + title); }
        catch (Throwable e) { failures++; System.out.println("FAILED " + title + ": " + e); }
    }

    static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }

    public static void main(String[] args) throws Exception {
        char[] secret = "contract".toCharArray();
        KeyStore keys = KeyStore.getInstance("PKCS12");
        try (FileInputStream in = new FileInputStream(args[0])) { keys.load(in, secret); }
        KeyManagerFactory km = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        km.init(keys, secret);
        TrustManagerFactory tm = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tm.init(keys);
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(km.getKeyManagers(), tm.getTrustManagers(), null);
        HttpsURLConnection.setDefaultSSLSocketFactory(tls.getSocketFactory());
        HttpsURLConnection.setDefaultHostnameVerifier((host, session) -> "localhost".equals(host));

        HttpsServer server = HttpsServer.create(new InetSocketAddress("localhost", 0), 0);
        server.setHttpsConfigurator(new HttpsConfigurator(tls));
        server.createContext("/code/-/do/submitReport", exchange -> {
            String form = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            synchronized (received) {
                received.add(new JSONObject(URLDecoder.decode(form.substring("packet=".length()), "UTF-8")));
            }
            byte[] body = answer.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, body.length == 0 ? -1 : body.length);
            try (OutputStream out = exchange.getResponseBody()) { out.write(body); }
        });
        server.start();
        String route = "https://localhost:" + server.getAddress().getPort() + "/code/example/project/-/issues/report";
        String endpoint = IssueReport.endpoint(route);
        String id = "7f1c2d3e-0000-4000-8000-000000000001";
        String packet = IssueReport.packet(route, "local.issue.v1").put("title", "Map does not open")
            .put("body", "Map does not open").put("operationId", id).toString();
        try {
            step("ci0ok a report sends one request with its operation id", () -> {
                received.clear();
                answer = "{\"accepted\":true,\"operationId\":\"" + id + "\"}";
                IssueReport.send(endpoint, packet, id);
                check(received.size() == 1, "requests: " + received.size());
                check(id.equals(received.get(0).optString("operationId")), "operation id: " + received.get(0));
            });
            step("ci0ok the receipt with that operation id confirms the report", () -> {
                answer = "{\"accepted\":true,\"operationId\":\"" + id + "\"}";
                check(IssueReport.send(endpoint, packet, id), "a matching receipt was refused");
            });
            step("ci0nr an answer with no receipt is not a confirmation", () -> {
                answer = "";
                check(!IssueReport.send(endpoint, packet, id), "an empty answer was taken as a receipt");
            });
            step("ci0nr a receipt with a wrong operation id is not a confirmation", () -> {
                answer = "{\"accepted\":true,\"operationId\":\"7f1c2d3e-0000-4000-8000-000000000002\"}";
                check(!IssueReport.send(endpoint, packet, id), "a receipt for another report was accepted");
            });
            step("ci0nr a receipt that does not accept the report is not a confirmation", () -> {
                answer = "{\"accepted\":false,\"operationId\":\"" + id + "\"}";
                check(!IssueReport.send(endpoint, packet, id), "a refused report was confirmed");
            });
        } finally { server.stop(0); }
        System.out.println(failures == 0 ? "ReportIssue: all steps passed" : "ReportIssue: " + failures + " failed");
        System.exit(failures == 0 ? 0 : 1);
    }
}
