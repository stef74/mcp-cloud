import sys,json,os,time,hashlib,urllib.request,urllib.parse,re,html,datetime
B="https://skitour.fr/api/";C="/tmp/skitour-cache";os.makedirs(C,exist_ok=True)
T={"massifs":("massifs","Liste des massifs (id, nom).",{},604800),
"sommets":("sommets","Sommets. m=ids massifs 'x,y'.",{"m":"ids massifs"},604800),
"departs":("departs","Departs. m=ids massifs.",{"m":"ids massifs"},604800),
"refuges":("refuges","Refuges. m=ids massifs.",{"m":"ids massifs"},604800),
"topos":("topos","Topos. m massif, ll 'lat,lon', s sommet, d depart, r refuge, p page.",{k:"" for k in "m ll s d r p".split()},86400),
"topo":("topo/{id}","Detail d'un topo.",{"id":"id topo"},86400),
"sorties":("sorties","Sorties recentes. a saison, j jours, m massif, ll, s, d, t topo,"
 " k dif 1-5, o orientation, g gpx, u, c=1 details, l limite, p page.",{k:"" for k in "a j f m ll s d t k o g u c l p".split()},900),
"sortie":("sortie/{id}","Detail d'une sortie et ses conditions.",{"id":"id sortie"},900),
"conditions":("conditions","Conditions (1 mois par defaut). a 'MM.AAAA', m, ll, s, d, t, k, o, u.",{k:"" for k in "a m ll s d t k o u".split()},900)}
def key():
 k=os.environ.get("SKITOUR_CLE")
 if k:return k.strip()
 p=os.path.expanduser("~/.config/skitour/cle");return open(p).read().strip() if os.path.exists(p) else ""
def call(n,a):
 path,_,_,ttl=T[n];a={k:str(v) for k,v in (a or {}).items() if v not in (None,"")}
 if "{id}" in path:path=path.replace("{id}",urllib.parse.quote(a.pop("id","")))
 u=B+path+("?"+urllib.parse.urlencode(a) if a else "");f=os.path.join(C,hashlib.md5(u.encode()).hexdigest())
 if os.path.exists(f) and time.time()-os.path.getmtime(f)<ttl:return open(f).read()
 r=urllib.request.urlopen(urllib.request.Request(u,headers={"cle":key()}),timeout=30).read().decode()
 if '"ERROR"' not in r[:40]:open(f,"w").write(r)
 return r
DROP={"recit","encoded","photos","participants","gpx"}
def clean(v,n):
 if isinstance(v,str):
  v=re.sub(r"\s+"," ",html.unescape(re.sub(r"<[^>]+>"," ",v))).strip();return v[:n]+"..." if len(v)>n else v
 if isinstance(v,list):return [clean(x,n) for x in v]
 if isinstance(v,dict):return {k:clean(x,n) for k,x in v.items()}
 return v
def slim(r,liste):
 try:d=json.loads(r)
 except Exception:return r[:60000]
 if isinstance(d,dict) and str(d.get("date","")).isdigit():
  d["date"]=datetime.date.fromtimestamp(int(d["date"])+7200).isoformat()
 if not isinstance(d,list):return json.dumps(clean(d,4000),ensure_ascii=False)[:60000]
 o=[]
 for x in d:
  if isinstance(x,dict):
   x={k:v for k,v in x.items() if not (liste and k in DROP)}
   if str(x.get("date","")).isdigit():x["date"]=datetime.date.fromtimestamp(int(x["date"])+7200).isoformat()
  o.append(clean(x,300))
 t=json.dumps(o,ensure_ascii=False)
 while len(t)>60000 and len(o)>1:o=o[:len(o)*3//4];t=json.dumps(o,ensure_ascii=False)
 return t if len(o)==len(d) else json.dumps({"tronque":"%d/%d resultats, affiner"%(len(o),len(d)),"res":o},ensure_ascii=False)
def out(m):sys.stdout.write(json.dumps(m)+"\n");sys.stdout.flush()
for line in sys.stdin:
 q=json.loads(line);i=q.get("id");m=q.get("method")
 if i is None:continue
 if m=="initialize":out({"jsonrpc":"2.0","id":i,"result":{"protocolVersion":q["params"].get("protocolVersion","2024-11-05"),"capabilities":{"tools":{}},"serverInfo":{"name":"skitour","version":"1"}}})
 elif m=="tools/list":
  L=[{"name":"skitour_"+n,"description":d+" Donnees skitour.fr (citer la source).",
   "inputSchema":{"type":"object","properties":{k:{"type":"string","description":v} for k,v in p.items()}}}
   for n,(_,d,p,_) in T.items()]
  out({"jsonrpc":"2.0","id":i,"result":{"tools":L}})
 elif m=="tools/call":
  try:
   n=q["params"]["name"].replace("skitour_","")
   t=slim(call(n,q["params"].get("arguments")),"{id}" not in T[n][0]);e=False
  except Exception as x:t="Erreur: %s"%x;e=True
  out({"jsonrpc":"2.0","id":i,"result":{"content":[{"type":"text","text":t}],"isError":e}})
 else:out({"jsonrpc":"2.0","id":i,"result":{}})
