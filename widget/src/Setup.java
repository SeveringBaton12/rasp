package by.bru.pairs.unofficial;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.Intent;
import android.os.Bundle;
import android.widget.*;
import org.json.*;
import java.util.*;

public class Setup extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        setResult(RESULT_CANCELED);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
        if (id == 0) { finish(); return; }
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(48,140,48,48);
        TextView title = new TextView(this);
        title.setText("пары.   БРУ\nВыберите группу для виджета");
        title.setTextSize(22);
        layout.addView(title);
        EditText input = new EditText(this);
        input.setHint("Например, ЗАР-261");
        input.setSingleLine();
        input.setText(Pairs.prefs(this).getString("group"+id,""));
        layout.addView(input);
        Spinner sub = new Spinner(this);
        layout.addView(sub);
        Button button = new Button(this);
        button.setText("Найти группу");
        layout.addView(button);
        setContentView(layout);
        button.setOnClickListener(v -> {
            String name = input.getText().toString().trim();
            button.setEnabled(false);
            Pairs.pool.execute(() -> {
                try {
                    JSONArray groups = Pairs.load("index").getJSONArray("groups");
                    String group = null;
                    for (int i=0; i<groups.length(); i++) {
                        JSONObject g = groups.getJSONObject(i);
                        if (name.equalsIgnoreCase(g.getString("name")) || name.equalsIgnoreCase(g.getString("id")))
                            group = g.getString("id");
                    }
                    if (group == null) {
                        runOnUiThread(() -> { input.setError("Группа не найдена"); button.setEnabled(true); });
                        return;
                    }
                    String key = group;
                    JSONObject data = Pairs.load("g/" + android.net.Uri.encode(key));
                    List<String> options = new ArrayList<>();
                    options.add("Все подгруппы");
                    JSONArray sections = data.getJSONArray("subs");
                    for (int i=0; i<sections.length(); i++) options.add(sections.getString(i));
                    runOnUiThread(() -> {
                        input.setEnabled(false);
                        sub.setAdapter(new ArrayAdapter<>(this,android.R.layout.simple_spinner_dropdown_item,options));
                        button.setText("Добавить виджет");
                        button.setEnabled(true);
                        button.setOnClickListener(click -> {
                            String section = sub.getSelectedItemPosition() > 0 ? sub.getSelectedItem().toString() : "";
                            Pairs.prefs(this).edit().putString("group"+id,key).putString("sub"+id,section).apply();
                            Pairs.refresh(this,id,data);
                            setResult(RESULT_OK,new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID,id));
                            finish();
                        });
                    });
                } catch (Exception e) {
                    runOnUiThread(() -> { input.setError("Не удалось получить расписание"); button.setEnabled(true); });
                }
            });
        });
    }
}
