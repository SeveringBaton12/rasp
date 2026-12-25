package by.bru.pairs.unofficial;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.net.Uri;
import android.widget.RemoteViews;
import java.io.*;
import java.net.*;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.*;
import org.json.*;

public class Pairs extends AppWidgetProvider {
    static final String SITE = "https://severingbaton12.github.io/rasp/";
    static final ExecutorService pool = Executors.newFixedThreadPool(2);
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("pairs", Context.MODE_PRIVATE); }

    static JSONObject load(String path) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(SITE + "data/" + path + ".json").openConnection();
        conn.setConnectTimeout(3000);
        conn.setReadTimeout(4000);
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
            StringBuilder buf = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) buf.append(line);
            return new JSONObject(buf.toString());
        } finally { conn.disconnect(); }
    }

    static void refresh(Context c, int id, JSONObject fresh) {
        SharedPreferences p = prefs(c);
        String group = p.getString("group"+id, "");
        String sub = p.getString("sub"+id, "");
        if (group.isEmpty()) return;
        RemoteViews view = new RemoteViews(c.getPackageName(), R.layout.pairs);
        String path = "g/" + Uri.encode(group);
        boolean offline = false;
        try {
            if (fresh == null) fresh = load(path);
            p.edit().putString("cache"+id, fresh.toString()).apply();
        } catch (Exception e) { offline = true; }
        String subject = "Нет предстоящих занятий", info = "Открыть расписание";
        try {
            if (fresh == null) fresh = new JSONObject(p.getString("cache"+id, ""));
            LocalDateTime now = LocalDateTime.now(ZoneId.of("Europe/Minsk"));
            LocalDateTime next = null;
            JSONArray lessons = fresh.getJSONArray("lessons");
            for (int i=0; i<lessons.length(); i++) {
                JSONObject row = lessons.getJSONObject(i);
                String section = row.optString("sub");
                if (!section.isEmpty() && !sub.isEmpty() && !sub.equals(section)) continue;
                String date = row.getString("d") + "T";
                LocalDateTime start = LocalDateTime.parse(date + row.getString("s"));
                if (!LocalDateTime.parse(date + row.getString("e")).isAfter(now)) continue;
                if (start.equals(next)) {
                    subject = "Несколько занятий одновременно";
                    info = start.format(DateTimeFormatter.ofPattern("dd.MM · HH:mm")) + " · выбрать подгруппу на сайте";
                } else if (next == null || start.isBefore(next)) {
                    next = start;
                    subject = row.getString("subj");
                    info = start.format(DateTimeFormatter.ofPattern("dd.MM · HH:mm")) + " · " + row.optString("room");
                    if (!section.isEmpty()) info += " · " + section;
                    if (!row.optString("note").isEmpty()) info += " · уточнить время";
                }
            }
        } catch (Exception e) { subject = "Проверьте расписание на сайте"; }
        view.setTextViewText(R.id.title, "пары.   " + group + (offline ? "   ·   офлайн" : ""));
        view.setTextViewText(R.id.subject, subject);
        view.setTextViewText(R.id.info, info);
        Intent open = new Intent(Intent.ACTION_VIEW, Uri.parse(SITE + "#/" + path));
        view.setOnClickPendingIntent(R.id.card, PendingIntent.getActivity(c,id,open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        AppWidgetManager.getInstance(c).updateAppWidget(id,view);
    }

    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        PendingResult result = goAsync();
        pool.execute(() -> {
            try { for (int id : ids) refresh(c,id,null); }
            finally { result.finish(); }
        });
    }

    @Override public void onDeleted(Context c, int[] ids) {
        for (int id : ids) prefs(c).edit().remove("group"+id).remove("sub"+id).remove("cache"+id).apply();
    }
}
