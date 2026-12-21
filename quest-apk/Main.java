package app.reelbox.quest;
import android.app.*;
import android.os.*;
import android.content.*;
import android.net.Uri;
import android.widget.*;
import android.view.Gravity;

public class Main extends Activity {
  TextView info;
  static LocalHost host;
  static Handler timer=new Handler(Looper.getMainLooper());
  static synchronized void stopHost(){
    try{if(host!=null)host.close();}catch(Exception ignored){}
    host=null;
  }
  static synchronized boolean startHost(android.content.res.AssetManager assets){
    try{
      if(host==null)host=new LocalHost(path->assets.open(path));
      timer.removeCallbacksAndMessages(null);
      timer.postDelayed(Main::stopHost,180000);
      return true;
    }catch(Exception e){return false;}
  }
  void launch(){
    info.setText("Starting Reelbox on this headset…");
    ResultReceiver ready=new ResultReceiver(new Handler(getMainLooper())){
      protected void onReceiveResult(int result,Bundle data){
        if(isFinishing()||isDestroyed())return;
        if(result!=1){info.setText("Could not start the local viewer. Close Reelbox and try again.");return;}
        Intent open=new Intent(Intent.ACTION_VIEW,Uri.parse("http://"+LocalHost.address+"/start.html"));
        open.setPackage("com.oculus.browser");
        try{startActivity(open);info.setText("Reelbox is running in Quest Browser. Choose Demo or Open model, then Wear model or Walk around.");}
        catch(ActivityNotFoundException e){info.setText("Open Quest Browser and visit http://"+LocalHost.address+"/start.html");}
      }
    };
    new Thread(()->ready.send(startHost(getApplicationContext().getAssets())?1:0,null)).start();
  }
  public void onCreate(Bundle b){
    super.onCreate(b);
    LinearLayout box=new LinearLayout(this);box.setOrientation(LinearLayout.VERTICAL);box.setGravity(Gravity.CENTER);box.setBackgroundColor(0xff101b2a);
    TextView title=new TextView(this);title.setText("REELBOX   /   QUEST");title.setTextSize(30);title.setTextColor(0xff75efd4);box.addView(title);
    info=new TextView(this);info.setTextSize(19);info.setGravity(Gravity.CENTER);info.setPadding(40,30,40,30);box.addView(info);
    Button button=new Button(this);button.setText("Open in Quest Browser");button.setOnClickListener(v->launch());box.addView(button);
    setContentView(box);launch();
  }
  protected void onNewIntent(Intent intent){super.onNewIntent(intent);launch();}
}
