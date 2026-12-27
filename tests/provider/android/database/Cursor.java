package android.database;
public class Cursor implements AutoCloseable {
  final String[] cols;
  final Object[][] rows;
  int at=-1;
  public Cursor(String[] c, Object value){this(c,new Object[][]{{value}});}
  public Cursor(String[] c, Object[][] r){cols=c;rows=r;}
  public int getColumnIndex(String name){return java.util.Arrays.asList(cols).indexOf(name);}
  public boolean moveToFirst(){at=0;return rows.length>0;}
  public boolean moveToNext(){return ++at<rows.length;}
  public boolean isNull(int n){return rows[at][n]==null;}
  public int getInt(int n){return (int)rows[at][n];}
  public String getString(int n){return (String)rows[at][n];}
  public void close(){}
}
