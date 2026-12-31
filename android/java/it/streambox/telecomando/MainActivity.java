package it.streambox.telecomando;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * La stessa pagina del telecomando che si apre nel browser, con sette cose che il browser non permette:
 * trova da sola la TV, si mette in orizzontale quando fa da controller, apre la tastiera quando sulla TV si sceglie un campo, usa i tasti del volume, vibra anche in silenzioso,
 * riceve i collegamenti condivisi dalle altre app e li apre sulla TV, manda la Diagnosi a chi aiuta con WhatsApp o quello che c'è.
 */
public class MainActivity extends Activity {
  private static final String ADDRESS = "indirizzo";

  private SharedPreferences saved;
  private WebView web;
  private LinearLayout setup;
  private TextView message;
  private EditText box;
  private Button search;
  /** La pagina è caricata: i tasti del volume possono andare alla TV. */
  private boolean ready;
  /** Collegamento condiviso da un'altra app, in attesa che la pagina sia pronta. */
  private String shared;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    saved = getPreferences(MODE_PRIVATE);
    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(getColor(R.color.fondo));
    root.addView(web = makeWeb());
    root.addView(setup = makeSetup());
    setContentView(root);
    // Riaperta dalle app recenti riceverebbe di nuovo l'ultimo collegamento.
    if (state == null && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) receive(getIntent());

    String address = saved.getString(ADDRESS, null);
    if (address == null) find();
    else open(address);
  }

  @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
  private WebView makeWeb() {
    WebView view = new WebView(this);
    view.setBackgroundColor(getColor(R.color.fondo));
    if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
    WebSettings settings = view.getSettings();
    settings.setJavaScriptEnabled(true);
    settings.setDomStorageEnabled(true);
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    // Le misure della pagina sono già pensate per il telefono.
    settings.setTextZoom(100);
    // La TV può aggiornarsi: si carica sempre la pagina di adesso.
    settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    view.addJavascriptInterface(new Bridge(), "StreamboxApp");
    view.setWebViewClient(new WebViewClient() {
      @Override
      public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
        // Il telecomando non porta da nessun'altra parte.
        return !Finder.isPrivate(request.getUrl().getHost()) || request.getUrl().getPort() != Finder.PORT;
      }

      @Override
      public void onPageFinished(WebView v, String url) {
        if (setup.getVisibility() == View.GONE) ready = true;
        openShared();
      }

      @Override
      public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
        // La TV è spenta, o il router le ha dato un altro indirizzo: si cerca di nuovo.
        if (request.isForMainFrame()) find();
      }

      @Override
      public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
        // Con lo schermo spento Android può chiudere la pagina per liberare memoria: si riparte da capo.
        ready = false;
        recreate();
        return true;
      }
    });
    return view;
  }

  private LinearLayout makeSetup() {
    int gap = dp(16);
    LinearLayout column = new LinearLayout(this);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setGravity(Gravity.CENTER_VERTICAL);
    column.setPadding(gap * 2, gap, gap * 2, gap);

    message = new TextView(this);
    message.setTextSize(20);
    message.setTextColor(getColor(R.color.testo));
    column.addView(message);

    search = new Button(this);
    search.setText("Cerca di nuovo");
    search.setAllCaps(false);
    search.setOnClickListener(v -> find());
    column.addView(search, row(gap));

    TextView label = new TextView(this);
    label.setText("Oppure scrivi l'indirizzo che vedi sulla TV, in Impostazioni › Telefoni:");
    label.setTextSize(16);
    column.addView(label, row(gap * 2));

    box = new EditText(this);
    box.setSingleLine();
    box.setHint("192.168.1.20");
    box.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_URI);
    box.setOnEditorActionListener((v, action, event) -> { openTyped(); return true; });
    column.addView(box, row(gap / 2));

    Button go = new Button(this);
    go.setText("Apri");
    go.setAllCaps(false);
    go.setOnClickListener(v -> openTyped());
    column.addView(go, row(gap / 2));
    column.setVisibility(View.GONE);
    return column;
  }

  private LinearLayout.LayoutParams row(int top) {
    LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
    params.topMargin = top;
    return params;
  }

  private int dp(int value) {
    return Math.round(value * getResources().getDisplayMetrics().density);
  }

  // --- Collegamento ---

  private void find() {
    ready = false;
    game(false);
    bars(getColor(R.color.fondo), true);
    setup.setVisibility(View.VISIBLE);
    web.setVisibility(View.GONE);
    search.setEnabled(false);
    message.setText("Cerco la TV sulla rete di casa…");
    new Thread(() -> {
      String address = Finder.find(saved.getString(ADDRESS, null));
      runOnUiThread(() -> {
        if (isDestroyed()) return;
        search.setEnabled(true);
        if (address != null) open(address);
        else message.setText("TV non trovata. Controlla che Streambox sia aperto sulla TV e che il telefono sia sul Wi-Fi di casa.");
      });
    }).start();
  }

  private void openTyped() {
    String host = box.getText().toString().trim().replaceFirst("^https?://", "").replaceFirst("[:/].*$", "");
    if (Finder.isPrivate(host)) open(host);
    else message.setText("Questo non è un indirizzo della rete di casa. È fatto così: 192.168.1.20");
  }

  private void open(String address) {
    saved.edit().putString(ADDRESS, address).apply();
    setup.setVisibility(View.GONE);
    web.setVisibility(View.VISIBLE);
    keyboard(false);
    web.loadUrl("http://" + address + ":" + Finder.PORT + "/");
  }

  // --- Condividi ---

  private void receive(Intent intent) {
    if (!Intent.ACTION_SEND.equals(intent.getAction())) return;
    String text = intent.getStringExtra(Intent.EXTRA_TEXT);
    Matcher link = Pattern.compile("https?://\\S+").matcher(text == null ? "" : text);
    if (link.find()) shared = link.group();
    else Toast.makeText(this, "Qui non c'è un collegamento da aprire sulla TV.", Toast.LENGTH_LONG).show();
  }

  private void openShared() {
    if (shared == null || !ready) return;
    web.evaluateJavascript("window.streamboxOpen?.(" + JSONObject.quote(shared) + ")", null);
    shared = null;
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    receive(intent);
  }

  // --- Tastiera e tasti ---

  private void keyboard(boolean show) {
    InputMethodManager input = getSystemService(InputMethodManager.class);
    if (show) {
      web.requestFocus();
      input.showSoftInput(web, 0);
    } else input.hideSoftInputFromWindow(web.getWindowToken(), 0);
  }

  /** Controller: schermo in orizzontale, da un verso o dall'altro, che resta acceso anche durante i filmati. */
  private void game(boolean on) {
    setRequestedOrientation(on ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
    if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
  }

  /** Le barre di Android seguono il fondo della pagina, che cambia con lo stile scelto sulla TV e con il controller. */
  private void bars(int color, boolean light) {
    web.setBackgroundColor(color);
    getWindow().setStatusBarColor(color);
    getWindow().setNavigationBarColor(color);
    getWindow().getDecorView().setSystemUiVisibility(light ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
  }

  /** Quello che la pagina può chiedere all'app: aprire e chiudere la tastiera, mettersi in posizione per giocare, colorare le barre, vibrare, mandare un testo. */
  private class Bridge {
    @JavascriptInterface
    public void keyboard(boolean show) {
      // Il campo della pagina deve prima avere il focus: un istante dopo la tastiera sa dove scrivere.
      web.postDelayed(() -> MainActivity.this.keyboard(show), 50);
    }

    @JavascriptInterface
    public void game(boolean on) {
      runOnUiThread(() -> MainActivity.this.game(on));
    }

    @JavascriptInterface
    public void bars(String color, boolean light) {
      int parsed = Color.parseColor(color);
      runOnUiThread(() -> MainActivity.this.bars(parsed, light));
    }

    /** Come risposta a un tocco, non come avviso: così il silenzioso non la ferma, e vale l'intensità scelta nelle impostazioni del telefono. */
    @JavascriptInterface
    public void vibrate(int ms) {
      AudioAttributes touch = new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION).build();
      getSystemService(Vibrator.class).vibrate(VibrationEffect.createOneShot(Math.max(1, Math.min(ms, 100)), VibrationEffect.DEFAULT_AMPLITUDE), touch);
    }

    @JavascriptInterface
    public void share(String text) {
      Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
      runOnUiThread(() -> startActivity(Intent.createChooser(send, "Manda la diagnosi")));
    }
  }

  @Override
  public boolean dispatchKeyEvent(KeyEvent event) {
    String key = event.getKeyCode() == KeyEvent.KEYCODE_VOLUME_UP ? "volumeUp"
        : event.getKeyCode() == KeyEvent.KEYCODE_VOLUME_DOWN ? "volumeDown" : null;
    if (key == null || !ready) return super.dispatchKeyEvent(event);
    if (event.getAction() == KeyEvent.ACTION_DOWN) web.evaluateJavascript("window.streamboxKey?.('" + key + "')", null);
    return true;
  }

  @Override
  protected void onPause() {
    web.onPause();
    super.onPause();
  }

  @Override
  protected void onResume() {
    super.onResume();
    web.onResume();
    openShared();
  }

  @Override
  protected void onDestroy() {
    web.destroy();
    super.onDestroy();
  }
}
