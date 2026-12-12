package com.zuzu.ai.assistant;

import android.app.Notification;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import com.getcapacitor.JSObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Zuzu AI Notification Listener.
 * Remembers the latest notifications so the assistant can read them out on request.
 */
public class ZuzuNotificationListener extends NotificationListenerService {

    private static final int MAX_RECENT = 60;

    public static class NotifItem {
        public String pkg;
        public String title;
        public String text;
        public long time;
    }

    private static final List<NotifItem> RECENT = new ArrayList<>();
    private static volatile ZuzuNotificationListener instance;

    public static boolean isConnected() {
        return instance != null;
    }

    public static List<NotifItem> getRecent() {
        synchronized (RECENT) {
            return new ArrayList<>(RECENT);
        }
    }

    public static void clearRecent() {
        synchronized (RECENT) {
            RECENT.clear();
        }
    }

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        instance = this;
    }

    @Override
    public void onListenerDisconnected() {
        instance = null;
        super.onListenerDisconnected();
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            handle(sbn);
        } catch (Exception ignored) {
            // Never crash the listener because of one odd notification.
        }
    }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null) return;
        String pkg = sbn.getPackageName();
        if (pkg == null || pkg.equals(getPackageName())) return;

        Notification n = sbn.getNotification();
        if (n == null) return;
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return;
        if ((n.flags & Notification.FLAG_ONGOING_EVENT) != 0) return;

        Bundle extras = n.extras;
        if (extras == null) return;
        CharSequence titleCs = extras.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence textCs = extras.getCharSequence(Notification.EXTRA_TEXT);
        String title = titleCs == null ? "" : titleCs.toString();
        String text = textCs == null ? "" : textCs.toString();
        if (title.isEmpty() && text.isEmpty()) return;

        NotifItem item = new NotifItem();
        item.pkg = pkg;
        item.title = title;
        item.text = text;
        item.time = System.currentTimeMillis();

        synchronized (RECENT) {
            RECENT.add(item);
            while (RECENT.size() > MAX_RECENT) {
                RECENT.remove(0);
            }
        }

        ZuzuAutomationPlugin.emitNotification(item);
    }

    /** Helper for the plugin to turn an item into a JS object. */
    public static JSObject toJs(NotifItem item) {
        JSObject o = new JSObject();
        o.put("package", item.pkg);
        o.put("title", item.title);
        o.put("text", item.text);
        o.put("time", item.time);
        return o;
    }
}
