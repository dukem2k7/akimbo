# Convert GoldSrc (HL1, v10) player .mdl -> compact JSON header + binary (geometry + selected anims) + PNG textures
import struct, sys, json, math, os
from PIL import Image

src, outdir, name = sys.argv[1], sys.argv[2], sys.argv[3]
d = open(src, 'rb').read()
I = lambda o: struct.unpack_from('<i', d, o)[0]
F = lambda o, n: struct.unpack_from('<%df' % n, d, o)
S = lambda o, n: d[o:o+n].split(b'\0')[0].decode('latin1')

nb, bi = I(140), I(144); nh, hi = I(156), I(160); ns, si = I(164), I(168)
nt, ti = I(180), I(184); nsr, nsf, ski = I(192), I(196), I(200); nbp, bpi = I(204), I(208)

bones = []
for b in range(nb):
    o = bi + b*112
    bones.append(dict(name=S(o, 32), parent=I(o+32), value=F(o+64, 6), scale=F(o+88, 6)))

def ang2quat(a):
    # HL AngleQuaternion (angles[0]=roll X, [1]=pitch Y, [2]=yaw Z)
    sy, cy = math.sin(a[2]*.5), math.cos(a[2]*.5)
    sp, cp = math.sin(a[1]*.5), math.cos(a[1]*.5)
    sr, cr = math.sin(a[0]*.5), math.cos(a[0]*.5)
    return (sr*cp*cy - cr*sp*sy, cr*sp*cy + sr*cp*sy, cr*cp*sy - sr*sp*cy, cr*cp*cy + sr*sp*sy)

def q2m(q, p):
    x, y, z, w = q
    return [[1-2*(y*y+z*z), 2*(x*y-w*z), 2*(x*z+w*y), p[0]],
            [2*(x*y+w*z), 1-2*(x*x+z*z), 2*(y*z-w*x), p[1]],
            [2*(x*z-w*y), 2*(y*z+w*x), 1-2*(x*x+y*y), p[2]],
            [0, 0, 0, 1]]
def mm(a, b): return [[sum(a[i][k]*b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]
def mv(m, v, w=1): return [m[i][0]*v[0]+m[i][1]*v[1]+m[i][2]*v[2]+m[i][3]*w for i in range(3)]

# bind pose = default bone values
world = []
for b in bones:
    m = q2m(ang2quat(b['value'][3:]), b['value'][:3])
    world.append(mm(world[b['parent']], m) if b['parent'] >= 0 else m)

# ---- sequences
seqs = {}
for q in range(ns):
    o = si + q*176
    seqs[S(o, 32)] = dict(fps=F(o+32, 1)[0], frames=I(o+56), motiontype=I(o+68), motionbone=I(o+72),
                          blends=I(o+120), animindex=I(o+124))

def decode(seq, frame, blend=0):
    base = seq['animindex'] + blend * nb * 12
    out = []
    for b in range(nb):
        ao = base + b*12
        offs = struct.unpack_from('<6H', d, ao)
        vals = []
        for j in range(6):
            v = bones[b]['value'][j]
            if offs[j]:
                p = ao + offs[j]; k = frame
                while True:
                    valid, total = d[p], d[p+1]
                    if total > k: break
                    k -= total; p += (valid + 1) * 2
                    if total == 0: break
                if valid > k: raw = struct.unpack_from('<h', d, p + (k+1)*2)[0]
                else: raw = struct.unpack_from('<h', d, p + valid*2)[0]
                v += raw * bones[b]['scale'][j]
            vals.append(v)
        pos = vals[:3]
        if b == seq['motionbone']:
            if seq['motiontype'] & 1: pos[0] = 0.0
            if seq['motiontype'] & 2: pos[1] = 0.0
        out.append((pos, ang2quat(vals[3:])))
    return out

# ---- geometry (bodypart 0, model 0)
bo = bpi
mo = I(bo + 72)
nverts, vinfo, vidx = I(mo+80), I(mo+84), I(mo+88)
nnorm, ninfo, nidx = I(mo+92), I(mo+96), I(mo+100)
vbone = d[vinfo:vinfo+nverts]; nbone = d[ninfo:ninfo+nnorm]
verts = [F(vidx + i*12, 3) for i in range(nverts)]
norms = [F(nidx + i*12, 3) for i in range(nnorm)]
skinref = struct.unpack_from('<%dh' % nsr, d, ski)

texs = []
for t in range(nt):
    o = ti + t*80
    texs.append(dict(name=S(o, 64), flags=I(o+64), w=I(o+68), h=I(o+72), index=I(o+76)))

P, N, UV, B, groups = [], [], [], [], []
idx = []
vmap = {}
for m in range(I(mo+72)):
    me = I(mo+76) + m*20
    ntri, triidx, sref = I(me), I(me+4), I(me+8)
    tex = texs[skinref[sref]]
    start = len(idx)
    p = triidx
    while True:
        c = struct.unpack_from('<h', d, p)[0]; p += 2
        if c == 0: break
        fan = c < 0; c = abs(c)
        cmds = []
        for _ in range(c):
            cmds.append(struct.unpack_from('<4h', d, p)); p += 8
        loc = []
        for (vi, ni, s, t) in cmds:
            key = (vi, ni, s, t, skinref[sref])
            if key not in vmap:
                vmap[key] = len(P)
                bw = world[vbone[vi]]
                P.append(mv(bw, verts[vi]))
                n = mv(world[nbone[ni]], norms[ni], 0); L = math.sqrt(sum(x*x for x in n)) or 1
                N.append([x/L for x in n])
                UV.append([s/tex['w'], t/tex['h']])
                B.append(vbone[vi])
            loc.append(vmap[key])
        for i in range(2, len(loc)):
            if fan: tri = (loc[0], loc[i-1], loc[i])
            elif i % 2: tri = (loc[i-1], loc[i-2], loc[i])
            else: tri = (loc[i-2], loc[i-1], loc[i])
            idx.extend(tri)
    groups.append(dict(tex=skinref[sref], start=start, count=len(idx)-start))

# merge consecutive groups with same tex
merged = []
for g in sorted(groups, key=lambda g: g['start']):
    if merged and merged[-1]['tex'] == g['tex'] and merged[-1]['start']+merged[-1]['count'] == g['start']:
        merged[-1]['count'] += g['count']
    else: merged.append(dict(g))

# textures -> PNG
os.makedirs(outdir, exist_ok=True)
texout = []
for t, tx in enumerate(texs):
    w, h = tx['w'], tx['h']
    pix = d[tx['index']:tx['index']+w*h]
    pal = d[tx['index']+w*h:tx['index']+w*h+768]
    im = Image.frombytes('P', (w, h), pix); im.putpalette(pal)
    masked = bool(tx['flags'] & 0x40)
    fn = '%s_t%d.png' % (name, t)
    if masked: im.save(os.path.join(outdir, fn), transparency=255)
    else: im.save(os.path.join(outdir, fn))
    texout.append(dict(file=fn, w=w, h=h, masked=masked))

# ---- anims
binparts = []
def push(arr, fmt):
    b = struct.pack('<%d%s' % (len(arr), fmt), *arr)
    off = sum(len(x) for x in binparts); binparts.append(b)
    pad = (-len(b)) % 4
    if pad: binparts.append(b'\0'*pad)
    return off

geo = dict(
    pos=push([c for v in P for c in v], 'f'),
    nrm=push([c for v in N for c in v], 'f'),
    uv=push([c for v in UV for c in v], 'f'),
    bone=push(B, 'H'),
    index=push(idx, 'H'),
    nverts=len(P), nindex=len(idx))

def pack_frames(frames):
    arr = []
    for fr in frames:
        for pos, q in fr:
            arr.extend([max(-32767, min(32767, round(c*128))) for c in pos])
            arr.extend([round(c*32767) for c in q])
    return push(arr, 'h')

GAIT = ['idle1', 'crouch_idle', 'walk', 'run', 'crouchrun', 'jump']
DEATH = ['death1', 'death2', 'head', 'back', 'forward', 'crouch_die']
AIMS = ['onehanded', 'mp5', 'ak47', 'carbine', 'shotgun', 'rifle', 'm249', 'grenade', 'knife']
anims = {}
for nm in GAIT + DEATH:
    sq = seqs[nm]
    step = 2 if sq['frames'] > 40 else 1
    frs = [decode(sq, f) for f in range(0, sq['frames'], step)]
    anims[nm] = dict(fps=sq['fps']/step, frames=len(frs), off=pack_frames(frs))
for a in AIMS:
    for pre in ('ref_aim_', 'crouch_aim_'):
        sq = seqs[pre + a]
        frs = [decode(sq, 0, bl) for bl in range(sq['blends'])]
        anims[pre + a] = dict(fps=0, frames=len(frs), off=pack_frames(frs), blend=True)

# upper-body action sequences: reloads (single blend) and shoots/swings/throws (level-pitch blend only)
for a in ['onehanded', 'mp5', 'ak47', 'carbine', 'shotgun', 'rifle', 'm249']:
    nm = 'ref_reload_' + a
    if nm in seqs:
        sq = seqs[nm]; step = 2
        frs = [decode(sq, f) for f in range(0, sq['frames'], step)]
        anims[nm] = dict(fps=sq['fps'] / step, frames=len(frs), off=pack_frames(frs))
for a in AIMS:
    nm = 'ref_shoot_' + a
    if nm in seqs:
        sq = seqs[nm]; mid = sq['blends'] // 2
        step = 2 if sq['frames'] > 20 else 1
        frs = [decode(sq, f, mid) for f in range(0, sq['frames'], step)]
        anims[nm] = dict(fps=sq['fps'] / step, frames=len(frs), off=pack_frames(frs))

hit = []
for h in range(nh):
    o = hi + h*32
    bb = struct.unpack_from('<ii6f', d, o)
    hit.append(dict(bone=bb[0], group=bb[1], min=bb[2:5], max=bb[5:8]))

bind = [dict(name=b['name'], parent=b['parent'], pos=b['value'][:3], quat=ang2quat(b['value'][3:])) for b in bones]
open(os.path.join(outdir, name + '.bin'), 'wb').write(b''.join(binparts))
json.dump(dict(name=name, bones=bind, textures=texout, groups=merged, geo=geo, anims=anims, hitboxes=hit,
               eye=F(76, 3), bbmin=F(112, 3), bbmax=F(124, 3)),
          open(os.path.join(outdir, name + '.json'), 'w'), separators=(',', ':'))
print(name, 'verts', len(P), 'tris', len(idx)//3, 'bin', sum(len(x) for x in binparts), 'groups', merged)
