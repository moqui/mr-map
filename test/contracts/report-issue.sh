#!/bin/sh
# Run the ReportIssue contract (ci0ok, ci0nr) on the host JVM.
# Needs ANDROID_JAR (android.jar of API 35) and JSON_JAR (org.json 20240303), as the gate's report job.
set -eu
cd "$(dirname "$0")/../.."
: "${ANDROID_JAR:?set ANDROID_JAR}" "${JSON_JAR:?set JSON_JAR}"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
awk -v f='+++ b/crates/moqui-mobile/gen/android/app/src/main/java/org/moqui/mobile/IssueReport.java' \
    '/^diff --git /{on=0} on&&/^\+/{print substr($0,2)} $0==f{getline;on=1}' android-release/framework.patch > "$out/IssueReport.java"
# A key pair for localhost that lives only for this run.
keytool -genkeypair -keystore "$out/tls.p12" -storetype PKCS12 -storepass contract -keypass contract -alias local \
    -keyalg EC -groupname secp256r1 -dname CN=localhost -ext SAN=dns:localhost -validity 2 > /dev/null 2>&1
javac -nowarn -cp "$JSON_JAR:$ANDROID_JAR" -d "$out" "$out/IssueReport.java" test/contracts/ReportIssue.java 2> "$out/javac.log" ||
    { cat "$out/javac.log"; exit 1; }
java -cp "$JSON_JAR:$ANDROID_JAR:$out" org.moqui.mobile.ReportIssue "$out/tls.p12"
