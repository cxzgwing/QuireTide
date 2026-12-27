package android.content;
public class SharedPreferences extends java.util.HashMap<String,String> {
 public SharedPreferences edit(){return this;}
 public String getString(String key,String fallback){return getOrDefault(key,fallback);}
 public SharedPreferences putString(String key,String value){put(key,value);return this;}
 public SharedPreferences remove(String key){super.remove(key);return this;}
 public void apply(){}
}
