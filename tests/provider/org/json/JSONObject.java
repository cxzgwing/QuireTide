package org.json;
public class JSONObject {
 final java.util.Map<String,Object> map=new java.util.HashMap<>();
 public JSONObject put(String k,Object v){map.put(k,v);return this;}
 public String getString(String key){return (String)map.get(key);}
 public int getInt(String key){return (int)map.get(key);}
 public boolean getBoolean(String key){return (boolean)map.get(key);}
}
