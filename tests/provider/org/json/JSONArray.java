package org.json;
import java.util.*;
// The stub persists in-memory array handles only during this JVM run.
public class JSONArray {
 static final Map<String,List<JSONObject>> state=new HashMap<>();
 final List<JSONObject> items=new ArrayList<>();
 public JSONArray(){}
 public JSONArray(String key){items.addAll(state.getOrDefault(key,List.of()));}
 public JSONArray put(JSONObject o){items.add(o);return this;}
 public JSONObject getJSONObject(int n){return items.get(n);}
 public int length(){return items.size();}
 public String toString(){String k=UUID.randomUUID().toString(); state.put(k,List.copyOf(items));return k;}
}
