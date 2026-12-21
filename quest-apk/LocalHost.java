package app.reelbox.quest;
import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import java.nio.charset.StandardCharsets;

final class LocalHost implements Closeable {
  interface Source {InputStream open(String path) throws IOException;}
  static final String address="127.0.0.1:18729";
  final Source files;
  final ServerSocket socket=new ServerSocket();
  final ThreadPoolExecutor pool=new ThreadPoolExecutor(6,6,0,TimeUnit.SECONDS,new ArrayBlockingQueue<Runnable>(80));
  LocalHost(Source files) throws IOException {
    this.files=files;
    socket.setReuseAddress(true);
    socket.bind(new InetSocketAddress("127.0.0.1",18729));
    new Thread(()->{
      while(!socket.isClosed())try{
        Socket s=socket.accept();
        try{pool.execute(()->serve(s));}catch(RejectedExecutionException e){s.close();}
      }catch(IOException e){break;}
    }).start();
  }
  static void headers(OutputStream out,String status,String type)throws IOException{
    out.write(("HTTP/1.1 "+status+"\r\nContent-Type: "+type+"\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
  }
  // Only listen for Reelbox desktop announcements. Never probe other hosts.
  static String discover() throws IOException {
    java.util.Map<String,String> peers=new java.util.LinkedHashMap<>();
    java.util.regex.Pattern name=java.util.regex.Pattern.compile("\"name\" *: *\"([^\"]{1,100})\"");
    try(DatagramSocket rx=new DatagramSocket(null)){
      rx.setReuseAddress(true);
      rx.bind(new InetSocketAddress(47801));
      rx.setSoTimeout(250);
      byte[] buf=new byte[1024];
      long until=System.nanoTime()+2500000000L;
      while(System.nanoTime()<until&&peers.size()<16){
        DatagramPacket pkt=new DatagramPacket(buf,buf.length);
        try{rx.receive(pkt);}catch(SocketTimeoutException timeout){continue;}
        if(!(pkt.getAddress() instanceof Inet4Address)||!pkt.getAddress().isSiteLocalAddress())continue;
        String json=new String(buf,0,pkt.getLength(),StandardCharsets.UTF_8);
        if(!json.startsWith("{\"app\":\"reelbox\",")||!json.endsWith(",\"port\":47800,\"v\":1}"))continue;
        java.util.regex.Matcher match=name.matcher(json);
        if(!match.find())continue;
        String ip=pkt.getAddress().getHostAddress();
        String pc=match.group(1).replaceAll("[^a-zA-Z0-9_. -]","_");
        peers.put(ip,"{\"ip\":\""+ip+"\",\"port\":47800,\"name\":\""+pc+"\"}");
      }
    }
    return "["+String.join(",",peers.values())+"]";
  }
  void serve(Socket socket){
    try(Socket s=socket){
      s.setSoTimeout(6000);
      BufferedReader in=new BufferedReader(new InputStreamReader(s.getInputStream(),StandardCharsets.US_ASCII));
      OutputStream out=s.getOutputStream();
      String line=in.readLine();
      if(line==null)return;
      String[] req=line.split(" ");
      boolean host=false,localApp=false;
      for(int n=0;n<100;n++){
        line=in.readLine();if(line==null||line.isEmpty())break;
        if(line.equalsIgnoreCase("Host: "+address))host=true;
        if(line.equalsIgnoreCase("X-Reelbox-Quest: discovery"))localApp=true;
      }
      if(!host||req.length!=3||!req[0].equals("GET")){headers(out,"403 Forbidden","text/plain");return;}
      String path=req[1].split("[?]",2)[0];
      if(path.equals("/discover")&&localApp){
        String peers=discover();
        headers(out,"200 OK","application/json");
        out.write(peers.getBytes(StandardCharsets.UTF_8));return;
      }
      if(path.equals("/"))path="/index.html";
      if(!path.matches("/[a-zA-Z0-9_./-]+")||path.contains("..")||path.contains("//")){headers(out,"400 Bad Request","text/plain");return;}
      String type=path.endsWith(".js")||path.endsWith(".mjs")?"text/javascript; charset=utf-8":path.endsWith(".html")?"text/html; charset=utf-8":path.endsWith(".wasm")?"application/wasm":"application/octet-stream";
      InputStream stream;
      try{stream=files.open(path.substring(1));}catch(IOException e){headers(out,"404 Not Found","text/plain");return;}
      try(InputStream file=stream){
        headers(out,"200 OK",type);
        byte[] b=new byte[32768];int count;
        while((count=file.read(b))!=-1)out.write(b,0,count);
      }
    }catch(IOException ignored){}
  }
  public void close()throws IOException{socket.close();pool.shutdownNow();}
}
