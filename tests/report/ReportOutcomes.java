// Run on the host JVM with the Android API and org.json on the classpath. See run.sh.
package org.moqui.mobile;

import java.util.HashMap;
import java.util.Map;
import org.json.JSONObject;

/** Checks the diagnostics default, the recorder labels and the delivery outcomes. */
public final class ReportOutcomes {
    private static final String ROUTE = "https://example.test/code/example/project/-/issues/report";
    private static final String ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    private static int failures;

    private static void check(boolean ok, String what) {
        if (!ok) { failures++; System.out.println("FAIL " + what); }
        else System.out.println("ok   " + what);
    }

    private static android.content.SharedPreferences prefs(Map<String,Object> stored) {
        return (android.content.SharedPreferences) java.lang.reflect.Proxy.newProxyInstance(
            ReportOutcomes.class.getClassLoader(), new Class<?>[]{android.content.SharedPreferences.class},
            (proxy, method, args) -> {
                if (!method.getName().equals("getBoolean")) throw new UnsupportedOperationException(method.getName());
                return stored.containsKey(args[0]) ? stored.get(args[0]) : args[1];
            });
    }

    private static JSONObject event(String code) throws Exception {
        Diagnostics d = new Diagnostics(IssueReport.OPERATIONS);
        d.reports(true, ROUTE, 1);
        d.record(code, 2);
        String snapshot = d.snapshot(ROUTE, 3);
        return snapshot.isEmpty() ? new JSONObject() : new JSONObject(snapshot).getJSONArray("events").getJSONObject(0);
    }

    private static int closedPort() throws Exception {
        try (java.net.ServerSocket socket = new java.net.ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress())) {
            return socket.getLocalPort();
        }
    }

    public static void main(String[] args) throws Exception {
        // 1. Diagnostics are off unless the reporter stored "on".
        Map<String,Object> none = new HashMap<>(), on = new HashMap<>(), off = new HashMap<>();
        on.put("report-telemetry", true);
        off.put("report-telemetry", false);
        check(!IssueReport.consented(prefs(none)), "diagnostics default off without a stored choice");
        check(IssueReport.consented(prefs(on)), "stored opt-in stays on");
        check(!IssueReport.consented(prefs(off)), "stored opt-out stays off");

        // 2. Each code names this app's own operation. Unknown codes keep the outcome.
        String[][] expected = {
            {"I00","map.search.submit"},
            {"I01","map.search.submit"},
            {"I02","map.search.submit"},
            {"I03","map.search.submit"},
            {"D00","map.search.submit"},
            {"D01","map.search.submit"},
            {"D02","map.search.submit"},
            {"D03","map.search.submit"},
            {"S00","map.search.submit"},
            {"S01","map.search.submit"},
            {"S02","map.search.submit"},
            {"S03","map.search.submit"},
            {"U00","map.search.submit"},
            {"U01","map.search.submit"},
            {"U02","map.search.submit"},
            {"U03","map.search.submit"},
            {"F02","ui.unknown"},
            {"L02","ui.unknown"},
            {"W02","ui.unknown"}
        };
        for (String[] row : expected)
            check(row[1].equals(event(row[0]).optString("action")), row[0] + " records " + row[1]);
        check("failed".equals(event("F02").optString("outcome")), "unknown code keeps its outcome");
        String[] foreign = {"finance.", "code.", "keyboard.", "phone.", "budget.", "workspace.", "input."};
        for (char letter : "IDSUFLW".toCharArray())
            for (int n = 0; n <= ("LW".indexOf(letter) >= 0 ? 2 : 5); n++) {
                String action = event(letter + "0" + n).optString("action");
                for (String name : foreign)
                    check(!action.startsWith(name), letter + "0" + n + " does not use another app's name " + name);
            }

        // 3. Each delivery case has its own message and reason code.
        IssueReport.Delivery refused = IssueReport.receipt(503, "", ID);
        check(refused.outcome == IssueReport.Delivery.REFUSED && refused.status == 503, "HTTP 503 is refused");
        check(refused.message().equals("The report server refused this report. HTTP 503."), "refusal shows the status");
        check("refused".equals(refused.reason()), "refusal reason code");
        IssueReport.Delivery declined = IssueReport.receipt(200, "{\"accepted\":false}", ID);
        check(declined.outcome == IssueReport.Delivery.REFUSED && declined.status == 200, "accepted:false is refused");
        IssueReport.Delivery other = IssueReport.receipt(200, "{\"accepted\":true,\"operationId\":\"other\"}", ID);
        check(other.outcome == IssueReport.Delivery.UNCONFIRMED, "receipt for another operation is unconfirmed");
        check(other.message().startsWith("No confirmation."), "mismatch keeps the no-confirmation message");
        check(IssueReport.receipt(200, "not json", ID).outcome == IssueReport.Delivery.UNCONFIRMED, "malformed receipt is unconfirmed");
        check(IssueReport.receipt(200, "{\"accepted\":true,\"operationId\":\"" + ID + "\"}", ID).outcome
            == IssueReport.Delivery.DELIVERED, "matching receipt is delivered");
        IssueReport.Delivery down = IssueReport.deliver("https://127.0.0.1:" + closedPort() + "/code/-/do/submitReport", "{}", ID, -1);
        check(down.outcome == IssueReport.Delivery.UNREACHABLE, "closed port is unreachable");
        check(down.message().startsWith("Cannot reach the report server."), "unreachable has its own message");
        check("unreachable".equals(down.reason()), "unreachable reason code");

        Diagnostics recorder = new Diagnostics(IssueReport.OPERATIONS);
        recorder.delivered("refused");
        check(recorder.delivery().isEmpty(), "no reason is kept while diagnostics are off");
        recorder.reports(true, ROUTE, 1);
        recorder.delivered("unreachable");
        check("unreachable".equals(recorder.delivery()), "recorder keeps the last delivery reason");
        recorder.reports(false, ROUTE, 2);
        check(recorder.delivery().isEmpty(), "turning diagnostics off clears the reason");

        if (failures > 0) throw new AssertionError(failures + " check(s) failed");
        System.out.println("ReportOutcomes passed");
    }
}
