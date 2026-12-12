import sys, json, os, shutil
src, outdir, name = sys.argv[1:4]
V, VT, VN = [], [], []; out = {}; P=[];UV=[];N=[];IDX=[]
for line in open(src, encoding='latin1'):
    p = line.split()
    if not p: continue
    if p[0]=='v': V.append([float(x) for x in p[1:4]])
    elif p[0]=='vt': VT.append([float(x) for x in p[1:3]])
    elif p[0]=='vn': VN.append([float(x) for x in p[1:4]])
    elif p[0]=='f':
        loc=[]
        for c in p[1:]:
            k = c.split('/'); key=tuple(k)
            if key not in out:
                out[key]=len(P)
                vi=int(k[0]); P.append(V[vi-1 if vi>0 else vi])
                UV.append(VT[int(k[1])-1] if len(k)>1 and k[1] else [0,0])
                N.append(VN[int(k[2])-1] if len(k)>2 and k[2] else [0,1,0])
            loc.append(out[key])
        for i in range(2,len(loc)): IDX.extend([loc[0],loc[i-1],loc[i]])
mn=[min(v[i] for v in P) for i in range(3)]; mx=[max(v[i] for v in P) for i in range(3)]
r=lambda a:[round(x,4) for v in a for x in v]
json.dump(dict(pos=r(P),uv=r(UV),nrm=r(N),index=IDX,min=mn,max=mx),open(os.path.join(outdir,name+'.json'),'w'),separators=(',',':'))
print(name,len(P),len(IDX)//3,'min',[round(x,3) for x in mn],'max',[round(x,3) for x in mx])
