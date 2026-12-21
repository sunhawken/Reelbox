package app.reelbox.quest;
import android.app.Service;
import android.os.*;
import android.content.Intent;
public class Host extends Service{
  LocalHost host;
  Handler timer=new Handler(Looper.getMainLooper());
  public IBinder onBind(Intent intent){return null;}
  public int onStartCommand(Intent intent,int flags,int id){
    ResultReceiver reply=intent.getParcelableExtra("ready");
    timer.removeCallbacksAndMessages(null);
    timer.postDelayed(()->stopSelf(),180000);
    new Thread(()->{
      synchronized(this){
        try{
          if(host==null)host=new LocalHost(path->getAssets().open(path));
          reply.send(1,null);
        }catch(Exception e){reply.send(0,null);}
      }
    }).start();
    return START_NOT_STICKY;
  }
  public synchronized void onDestroy(){
    timer.removeCallbacksAndMessages(null);
    try{if(host!=null)host.close();}catch(Exception ignored){}
    super.onDestroy();
  }
}
