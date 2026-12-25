"""Adds Zuzu automation services to the generated AndroidManifest.xml (safe to run twice)."""
import os
import xml.etree.ElementTree as ET

p = "android/app/src/main/AndroidManifest.xml"
assert os.path.exists(p), "Missing " + p
s = open(p, encoding="utf-8").read()

block = "\n".join([
    '        <service',
    '            android:name=".ZuzuAccessibilityService"',
    '            android:exported="true"',
    '            android:label="Zuzu AI Accessibility"',
    '            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE">',
    '            <intent-filter>',
    '                <action android:name="android.accessibilityservice.AccessibilityService" />',
    '            </intent-filter>',
    '            <meta-data',
    '                android:name="android.accessibilityservice"',
    '                android:resource="@xml/zuzu_accessibility_config" />',
    '        </service>',
    '        <service',
    '            android:name=".ZuzuNotificationListener"',
    '            android:exported="true"',
    '            android:label="Zuzu AI Notification Access"',
    '            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">',
    '            <intent-filter>',
    '                <action android:name="android.service.notification.NotificationListenerService" />',
    '            </intent-filter>',
    '        </service>',
    '    </application>',
])

if "ZuzuAccessibilityService" not in s:
    s = s.replace("</application>", block, 1)

if "ZuzuScreenShareService" not in s:
    screen_svc = "\n".join([
        '        <service',
        '            android:name=".ZuzuScreenShareService"',
        '            android:enabled="true"',
        '            android:exported="false"',
        '            android:foregroundServiceType="mediaProjection" />',
        '    </application>',
    ])
    s = s.replace("</application>", screen_svc, 1)

if "REQUEST_INSTALL_PACKAGES" not in s:
    s = s.replace(
        "<application",
        '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application',
        1,
    )

if ".zuzuupdate" not in s:
    provider = "\n".join([
        '        <provider',
        '            android:name="androidx.core.content.FileProvider"',
        '            android:authorities="${applicationId}.zuzuupdate"',
        '            android:exported="false"',
        '            android:grantUriPermissions="true">',
        '            <meta-data',
        '                android:name="android.support.FILE_PROVIDER_PATHS"',
        '                android:resource="@xml/zuzu_update_paths" />',
        '        </provider>',
        '    </application>',
    ])
    s = s.replace("</application>", provider, 1)

open(p, "w", encoding="utf-8").write(s)
ET.parse(p)
print("Automation, ScreenShare & In-App Update entries added to AndroidManifest.xml and XML validated")
