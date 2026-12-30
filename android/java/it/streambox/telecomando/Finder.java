package it.streambox.telecomando;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.net.SocketException;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/** Cerca Streambox tra gli indirizzi della rete di casa. */
final class Finder {
  static final int PORT = 8787;
  private static final int CONNECT_MS = 700;
  private static final int THREADS = 64;
  private static final Pattern PRIVATE =
      Pattern.compile("(10|192\\.168|172\\.(1[6-9]|2\\d|3[01]))(\\.(25[0-5]|2[0-4]\\d|1?\\d?\\d))+");
  private static final Pattern IPV4 = Pattern.compile("\\d{1,3}(\\.\\d{1,3}){3}");

  private Finder() {}

  static boolean isPrivate(String host) {
    return host != null && IPV4.matcher(host).matches() && PRIVATE.matcher(host).matches();
  }

  /** L'indirizzo della TV, o null. Si prova per primo quello dell'ultima volta. */
  static String find(String last) {
    if (last != null && isStreambox(last, PORT)) return last;
    ExecutorService pool = Executors.newFixedThreadPool(THREADS);
    try {
      ExecutorCompletionService<String> results = new ExecutorCompletionService<>(pool);
      List<String> all = neighbours();
      for (String address : all) results.submit(() -> isStreambox(address, PORT) ? address : null);
      for (int i = 0; i < all.size(); i++) {
        String found = results.take().get();
        if (found != null) return found;
      }
    } catch (InterruptedException | ExecutionException e) {
      return null;
    } finally {
      pool.shutdownNow();
    }
    return null;
  }

  /** I 254 indirizzi vicini a ognuno di quelli del telefono: le reti di casa sono fatte così. */
  private static List<String> neighbours() {
    List<String> out = new ArrayList<>();
    try {
      for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
        if (!network.isUp() || network.isLoopback()) continue;
        for (InetAddress address : Collections.list(network.getInetAddresses())) {
          String own = address.getHostAddress();
          if (!(address instanceof Inet4Address) || !isPrivate(own)) continue;
          String prefix = own.substring(0, own.lastIndexOf('.') + 1);
          for (int i = 1; i < 255; i++) if (!own.equals(prefix + i)) out.add(prefix + i);
        }
      }
    } catch (SocketException e) {
      // Nessuna rete: non c'è nulla da cercare.
    }
    return out;
  }

  static boolean isStreambox(String address, int port) {
    try (Socket socket = new Socket()) {
      socket.connect(new InetSocketAddress(address, port), CONNECT_MS);
    } catch (IOException e) {
      return false;
    }
    HttpURLConnection connection = null;
    try {
      connection = (HttpURLConnection) new URL("http://" + address + ":" + port + "/").openConnection();
      connection.setConnectTimeout(CONNECT_MS);
      connection.setReadTimeout(3000);
      connection.setInstanceFollowRedirects(false);
      if (connection.getResponseCode() != 200) return false;
      ByteArrayOutputStream page = new ByteArrayOutputStream();
      byte[] buffer = new byte[4096];
      try (InputStream in = connection.getInputStream()) {
        for (int n; page.size() < 65536 && (n = in.read(buffer)) > 0; ) page.write(buffer, 0, n);
      }
      return page.toString("UTF-8").contains("<title>Telecomando Streambox<");
    } catch (IOException e) {
      return false;
    } finally {
      if (connection != null) connection.disconnect();
    }
  }
}
