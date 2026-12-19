// Run on the host JVM with the Android API and org.json on the classpath.
package org.moqui.mobile;

import java.util.UUID;
import org.json.JSONObject;

public final class ReportContract {
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError();
    }

    public static void main(String[] args) throws Exception {
        String route="https://example.test/code/example/project/-/issues/report";
        String detail="Cannot play\nAfter reconnecting";
        String id=UUID.randomUUID().toString();
        JSONObject report=IssueReport.packet(route,"local.issue.v1")
            .put("title",IssueReport.subject(detail)).put("body",detail).put("operationId",id);
        check("https://example.test/code/-/do/submitReport".equals(IssueReport.endpoint(route)));
        check(report.getBoolean("confidential"));
        check("example/project".equals(report.getString("project")));
        check("Cannot play".equals(report.getString("title")));
        check(detail.equals(report.getString("body")));
        check(!report.has("reason") && !report.has("evidence"));
        StringBuilder longLine=new StringBuilder();
        for (int i=0;i<100;i++) longLine.appendCodePoint(0x1f600);
        check(IssueReport.subject(longLine.toString()).length()==160);
        Diagnostics d=new Diagnostics();
        d.reports(true,route,1);
        d.record("A02",2);
        check(!d.snapshot(route,3).isEmpty());
        d.reports(false,route,4);
        check(d.snapshot(route,5).isEmpty());
        check(IssueReport.verified("https://example.test/code/","invalid")==null);
    }
}
