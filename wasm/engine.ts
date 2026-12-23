// Static memory layout (bytes). Attack tables below 12K belong to attacks.ts.
// 16K PST, 20K Zobrist, 32K history, 64K position stack, 512K TT.
// Each 4096-byte frame holds mailbox, masks, hash, then 384 move/score pairs.
import { table, sliders, attacker, attacks, pins } from "./attacks"
export { attacker, attacks, pins }
@external("env","now") declare function now():f64
const ROOT=65536, TT=524288, MATE=30000
let nodes=0, stopped=false, limit:f64=0, prior=0, allowed=0
let best=0, answer=0, reply=0, deep=false
@inline function bit(s:i32):u64 { return u64(1)<<s }
@inline function piece(b:i32,s:i32):i32 { return load<u8>(b+s) }
@inline function bits(b:i32,p:i32):u64 { return load<u64>(b+64+8*p) }
@inline function occ(b:i32):u64 { return bits(b,8)|bits(b,16) }
@inline function key(b:i32):i32 { return load<i32>(b+256) }
@inline function toggle(b:i32,p:i32,s:i32):void {
  let a=b+64+8*p, c=b+64+8*(p&24)
  store<u64>(a,load<u64>(a)^bit(s))
  store<u64>(c,load<u64>(c)^bit(s))
  store<i32>(b+256,key(b)^load<i32>(20480+4*(64*p+s)))
}
function set(b:i32,s:i32,p:i32):void {
  let old=piece(b,s)&31
  if(old) toggle(b,old,s)
  if(p) toggle(b,p&31,s)
  store<u8>(b+s,p)
}
@inline function king(b:i32,c:i32):i32 { return i32(ctz(bits(b,c+6))) }
function attacked(b:i32,s:i32,c:i32):bool {
  if((table(c==8?0:1,s)&bits(b,c+1))|(table(2,s)&bits(b,c+2))|(table(3,s)&bits(b,c+6))) return true
  let q=bits(b,c+5), o=occ(b)
  return ((sliders(s,0,o)&(q|bits(b,c+4)))|(sliders(s,4,o)&(q|bits(b,c+3))))!=0
}
function rights(b:i32):i32 {
  let h=0
  for(let i=0;i<2;i++){
    let s=i*56,c=8+i*8
    if(piece(b,s+4)==c+6){
      if(piece(b,s)==c+4) h^=load<i32>(27000+8*i)
      if(piece(b,s+7)==c+4) h^=load<i32>(27004+8*i)
    }
  }
  return h
}
// Move encoding matches rootMoveKey. EP stores the empty destination.
function make(b:i32,c:i32,m:i32):bool {
  let f=m>>9,t=(m>>3)&63,p=piece(b,f),k=p&7,n=b+4096
  memory.copy(n,b,264)
  store<i32>(n+264,load<i32>(b+264))
  set(n,f,0)
  if(k==1 && t==load<i32>(b+260)) set(n,t^(8),0)
  if(k==6 && abs(t-f)==2){
    set(n,t>f?f+3:f-4,0)
    set(n,(t+f)>>1,c|36)
  }
  set(n,t,(m&7)?(c|32|(m&7)):(p|32))
  if(attacked(n,king(n,c),24-c)) return false
  store<i32>(n+256,key(n)^load<i32>(27048)^rights(n)^rights(b))
  let ep=-1
  if(k==1 && abs(t-f)==16){
    let dest=(t+f)>>1
    let candidates=table(c==8?1:0,dest)&bits(n,25-c)
    while(candidates){
      let a=i32(ctz(candidates))
      candidates&=candidates-1
      let tmp=n+4096
      memory.copy(tmp,n,264)
      set(tmp,a,0); set(tmp,t,0); set(tmp,dest,25-c)
      if(!attacked(tmp,king(tmp,24-c),c)){ ep=dest; break }
    }
  }
  store<i32>(n+260,ep)
  return true
}
@inline function hash(b:i32):i32 {
  let ep=load<i32>(b+260)
  return key(b)^(ep<0?0:load<i32>(27016+4*(ep&7)))
}
@inline function targets(s:i32,k:i32,o:u64):u64 {
  if(k==2) return table(2,s)
  if(k==6) return table(3,s)
  if(k==3) return sliders(s,4,o)
  if(k==4) return sliders(s,0,o)
  return sliders(s,4,o)|sliders(s,0,o)
}
function generate(b:i32,c:i32,captures:bool):i32 {
  let own=bits(b,c),enemy=bits(b,24-c),o=own|enemy,src=own,end=b+512
  let ep=load<i32>(b+260)
  while(src){
    let f=i32(ctz(src)), p=piece(b,f), k=p&7
    src&=src-1
    let dest:u64=0
    if(k==1){
      dest=table(c==8?1:0,f)&(enemy|(ep>=0?bit(ep):u64(0)))
      let step=c==8?8:-8,t=f+step
      if(!(o&bit(t)) && (!captures || t<8 || t>=56)){
        dest|=bit(t)
        if((f>>3)==(c==8?1:6) && !(o&bit(t+step))) dest|=bit(t+step)
      }
    }else{
      dest=targets(f,k,o)&(captures?enemy:~own)
      if(!captures && k==6 && p==c+6 && f==(c==8?4:60) && !attacked(b,f,24-c)){
        if(piece(b,f+3)==c+4 && !(o&(bit(f+1)|bit(f+2))) && !attacked(b,f+1,24-c)) dest|=bit(f+2)
        if(piece(b,f-4)==c+4 && !(o&(bit(f-1)|bit(f-2)|bit(f-3))) && !attacked(b,f-1,24-c)) dest|=bit(f-2)
      }
    }
    while(dest){
      let t=i32(ctz(dest)),m=(f<<9)|(t<<3)
      dest&=dest-1
      if(k==1 && (t<8 || t>=56)){
        for(let a=5;a>=2;a--){ store<i32>(end,m|a); end+=8 }
      }else{ store<i32>(end,m); end+=8 }
    }
  }
  return end
}
export function perft(b:i32,c:i32,d:i32):i64 {
  if(!d) return 1
  let end=generate(b,c,false),count:i64=0
  for(let i=b+512;i<end;i+=8)
    if(make(b,c,load<i32>(i))) count+=perft(b+4096,24-c,d-1)
  return count
}
// Taper the original piece-square tables by remaining material.
function evaluate(b:i32,c:i32):i32 {
  let mg=0,eg=0,phase=0,o=occ(b),side=0
  for(let color=8;color<=16;color+=8){
    let sign=color==c?1:-1, own=bits(b,color), enemy=24-color
    let pawns=bits(b,color+1), other=bits(b,enemy+1)
    let danger:u64=0, scan=other
    while(scan){
      danger|=table(color==8?0:1,i32(ctz(scan)))
      scan&=scan-1
    }
    if(popcnt(bits(b,color+3))>=2) side+=sign*32
    let ring=table(3,king(b,enemy))
    let src=own
    while(src){
      let s=i32(ctz(src)), k=piece(b,s)&7
      src&=src-1
      let idx=16384+4*(64*k+(s^(color==8?56:0)))
      mg+=sign*load<i16>(idx)
      eg+=sign*load<i16>(idx+2)
      let file=u64(0x0101010101010101)<<(s&7)
      if(k==1){
        let adj=((s&7)?file>>1:u64(0))|((s&7)<7?file<<1:u64(0))
        if(!(pawns&adj)) side-=sign*12
        if(pawns&file&~bit(s)) side-=sign*8
        let rank=(s^(color==8?0:56))>>3
        let front=color==8?u64(-1)<<((rank+1)*8):u64(-1)>>((rank+1)*8)
        if(!(other&front&(file|adj))){
          mg+=sign*rank*rank
          eg+=sign*rank*rank*3
        }
      }else if(k<6){
        phase+=k==5?4:k==4?2:1
        let moves=targets(s,k,o)&~own
        side+=sign*(i32(popcnt(moves&~danger))-(k<=3?4:7))*(k<=3?4:k==4?2:1)
        mg+=sign*i32(popcnt(moves&ring))*9
        if(k==4 && !(file&pawns)) side+=sign*((file&other)?10:20)
      }else{
        mg+=sign*12*i32(popcnt(table(3,s)&pawns))
      }
    }
  }
  phase=min(24,phase)
  return side+(mg*phase+eg*(24-phase))/24+8
}
@inline function entry(h:i32):i32 { return TT+((h&262143)<<4) }
@inline function history(c:i32,m:i32):i32 { return 32768+(c-8)*1024+(m>>3)*2 }
function order(b:i32,c:i32,end:i32,pv:i32):void {
  for(let i=b+512;i<end;i+=8){
    let m=load<i32>(i),v=piece(b,(m>>3)&63)&7,k=piece(b,m>>9)&7
    let score:i32=load<i16>(history(c,m))
    if(v || (m&7)) score=50000+100*v-k+200*(m&7)
    else if(m==load<i32>(b+272)) score=40000
    if(m==pv) score=100000
    store<i32>(i+4,score)
  }
}
function pick(i:i32,end:i32):i32 {
  let top=i
  for(let j=i+8;j<end;j+=8)
    if(load<i32>(j+4)>load<i32>(top+4)) top=j
  let m=load<i32>(top)
  store<i64>(top,load<i64>(i))
  return m
}
function draw(b:i32,h:i32):bool {
  let count=0
  // Positions before a synthetic pass cannot be reached by legal repetition.
  let barrier=load<i32>(b+264)
  for(let a=b-8192;a>barrier;a-=8192)
    if(hash(a)==h && ++count==2) return true
  for(let j=0;j<(barrier==ROOT?prior:0);j++)
    if(load<i32>(28000+j*4)==h && ++count==2) return true
  let heavy=bits(b,9)|bits(b,17)|bits(b,12)|bits(b,20)|bits(b,13)|bits(b,21)
  return !heavy && popcnt(occ(b))<=3
}
function search(b:i32,c:i32,d:i32,alpha:i32,beta:i32,ply:i32,passed:bool=false):i32 {
  if((++nodes&255)==0 && now()>=limit) stopped=true
  if(stopped || ply>=94) return 0
  let h=hash(b)
  if(ply && !passed && draw(b,h)) return 0
  if(ply && popcnt(occ(b))==3 && (bits(b,9)|bits(b,17))!=0) return pawnScore(b,c)
  let slot=entry(h),pv=0,start=alpha
  if(load<i32>(slot)==h){
    pv=load<i32>(slot+4)
    // A fail-low node has an upper bound even without a preferred move.
    let storedDepth=i32(load<i16>(slot+8))
    if(ply && storedDepth>0 && storedDepth>=d){
      let val:i32=load<i16>(slot+10),flag=load<i32>(slot+12)
      if(val>29000) val-=ply
      if(val< -29000) val+=ply
      if(flag==0 || (flag==1 && val>=beta) || (flag==2 && val<=alpha)) return val
    }
  }
  let check=attacked(b,king(b,c),24-c)
  // A shallow non-PV position comfortably above beta seldom needs
  // a full search. Keep sparse endings, checks and mate windows exact.
  let scout=beta==alpha+1 && abs(beta)<29000
  if(deep && scout && !check && d>0 && d<=3 && popcnt(occ(b))>=12 &&
     popcnt(bits(b,c)&~bits(b,c+1))>=3 && evaluate(b,c)>=beta+130*d) return beta
  // Probe a pass only at non-PV nodes with enough material to avoid
  // typical zugzwangs. Never pass twice or use a probe to announce mate.
  if(!passed && !check && d>=4 && beta==alpha+1 && abs(beta)<29000 &&
     popcnt(bits(b,c)&~bits(b,c+1))>=3 && popcnt(occ(b))>=12 && evaluate(b,c)>=beta){
    let child=b+4096
    memory.copy(child,b,264)
    store<i32>(child+256,key(b)^load<i32>(27048))
    store<i32>(child+260,-1)
    store<i32>(child+264,child)
    let probe=-search(child,24-c,d-3-d/5,-beta,1-beta,ply+1,true)
    if(stopped) return 0
    if(probe>=beta && probe<29000) return beta
  }
  if(d<=0 && !check){
    let stand=evaluate(b,c)
    if(stand>=beta) return stand
    alpha=max(alpha,stand)
  }
  let end=generate(b,c,d<=0 && !check)
  order(b,c,end,ply?pv:best)
  let legal=0,move=0
  for(let i=b+512;i<end;i+=8){
    let m=pick(i,end)
    if(!ply && allowed && !load<u8>(458752+m)) continue
    if(!make(b,c,m)) continue
    let quiet=!(m&7) && !piece(b,(m>>3)&63) && ((m>>3)&63)!=load<i32>(b+260)
    let depth=d-1,score=0
    if(legal++==0){
      score=-search(b+4096,24-c,depth,-beta,-alpha,ply+1)
    }else{
      // Reduce late quiet alternatives more aggressively at scout nodes.
      // Any improvement must survive a full-depth re-search.
      let cut=d>=3 && legal>(deep?3:4) && quiet && !check && (!deep || m!=load<i32>(b+272)) &&
        !attacked(b+4096,king(b+4096,24-c),c)
      let reduction=0
      if(cut && !deep) reduction=legal>10 && d>=5?2:1
      if(cut && deep){
        reduction=1
        if(d>=4 && (legal>=8 || scout)) reduction++
        if(d>=6 && legal>=12 && scout) reduction++
        if(d>=8 && legal>=20) reduction++
      }
      score=-search(b+4096,24-c,depth-reduction,-alpha-1,-alpha,ply+1)
      if(reduction && score>alpha) score=-search(b+4096,24-c,depth,-alpha-1,-alpha,ply+1)
      if(score>alpha && score<beta) score=-search(b+4096,24-c,depth,-beta,-alpha,ply+1)
    }
    if(stopped) return 0
    if(score>alpha){
      alpha=score
      move=m
      if(!ply){
        answer=m
        let child=hash(b+4096),a=entry(child)
        reply=load<i32>(a)==child?load<i32>(a+4):0
      }
      if(alpha>=beta){
        if(quiet && d>0){
          store<i32>(b+272,m)
          let a=history(c,m)
          store<i16>(a,min(30000,load<i16>(a)+d*d))
        }
        break
      }
    }
  }
  if(!legal && (check || d>0)) return check?ply-MATE:0
  if(d>0 && (move || (d>=4 && popcnt(occ(b))>=12))){
    store<i32>(slot,h); store<i32>(slot+4,move)
    store<i16>(slot+8,d)
    store<i16>(slot+10,alpha>29000?alpha+ply:alpha< -29000?alpha-ply:alpha)
    store<i32>(slot+12,alpha>=beta?1:alpha<=start?2:0)
  }
  return alpha
}
export function init(c:i32,ep:i32,count:i32,subset:i32):void {
  memory.fill(ROOT+64,0,200)
  for(let s=0;s<64;s++){
    let p=piece(ROOT,s)&31
    if(p) toggle(ROOT,p,s)
  }
  store<i32>(ROOT+256,key(ROOT)^rights(ROOT)^(c==16?load<i32>(27048):0))
  store<i32>(ROOT+260,ep)
  store<i32>(ROOT+264,ROOT)
  prior=count; allowed=subset; best=0; nodes=0
  memory.fill(32768,0,16384)
  memory.fill(TT,0,4194304)
  for(let i=0;i<96;i++) store<i32>(ROOT+i*4096+272,0)
}
export function iterate(c:i32,d:i32,deadline:f64):i32 {
  limit=deadline; stopped=false; answer=0; reply=0
  // Start near the last completed score, retrying outside the window
  // before exposing a move or score to the coordinator.
  let center=load<i32>(30004)
  deep=d>=8
  let narrow=deep && best!=0 && abs(center)<29000
  let lo=narrow?center-32:-31000, hi=narrow?center+32:31000
  let score=search(ROOT,c,d,lo,hi,0)
  if(!stopped && (score<=lo || score>=hi)){
    if(answer) best=answer
    answer=0; reply=0
    score=search(ROOT,c,d,-31000,31000,0)
  }
  store<i32>(30000,nodes)
  if(stopped || !answer) return 0
  best=answer
  store<i32>(30004,score); store<i32>(30008,reply)
  return best
}


// Lazy king-and-pawn retrograde solver. Canonical pawn moves north.
// Each square owns two 4096-byte planes (attacker and defender to move).
const KPK=4718592
function promotionWins(t:i32,a:i32,d:i32):bool {
  if((table(3,t)&bit(d)) && !(table(3,t)&bit(a))) return false
  let safe=table(3,d)&~(table(3,a)|bit(a)|bit(t))
  for(let k=5;k>=4;k--){
    let rays=targets(t,k,bit(a))
    if((rays&bit(d)) || (safe&~rays)) return true
  }
  return false
}
export function pawnTable(p:i32):i32 {
  let base=KPK+8192*p
  if(load<u8>(50000+p)) return base
  let next=p+8, advance=next<56?pawnTable(next):0
  let twice=p<16?pawnTable(p+16):0
  let attacks=table(1,p)
  for(let pair=0;pair<4096;pair++){
    let a=pair>>6,d=pair&63,v=0
    if(a!=next && d!=next && !(attacks&bit(d))){
      v=advance?i32(load<u8>(advance+4096+pair)):i32(promotionWins(next,a,d))
      if(twice && a!=p+16 && d!=p+16){
        let two:i32=load<u8>(twice+4096+pair)
        if(two && (!v || two<v)) v=two
      }
    }
    store<u8>(51000+pair,v)
  }
  let changed=true
  while(changed){
    changed=false
    for(let pair=0;pair<4096;pair++){
      let a=pair>>6,d=pair&63
      if(a==p || d==p || a==d || (table(3,a)&bit(d))) continue
      if(!(attacks&bit(d))){
        let v:i32=load<u8>(51000+pair),moves=table(3,a)
        while(moves){
          let to=i32(ctz(moves))
          moves&=moves-1
          let value:i32=load<u8>(base+4096+64*to+d)
          if(value && (!v || value<v)) v=value
        }
        if(v && load<u8>(base+pair)!=v+1){
          store<u8>(base+pair,v+1)
          changed=true
        }
      }
      let worst=0, steps=table(3,d)&~(table(3,a)|bit(a)|attacks)
      while(steps){
        let value:i32=load<u8>(base+64*a+i32(ctz(steps)))
        steps&=steps-1
        if(!value){ worst=-1; break }
        worst=max(worst,i32(value))
      }
      if((worst>0 || (worst==0 && (attacks&bit(d))!=0)) && load<u8>(base+4096+pair)!=worst+1){
        store<u8>(base+4096+pair,worst+1)
        changed=true
      }
    }
  }
  store<u8>(50000+p,1)
  return base
}
function pawnScore(b:i32,c:i32):i32 {
  let up=bits(b,9)!=0, flip=up?0:56, owner=up?8:16
  let p=i32(ctz(bits(b,owner+1)))^flip
  let a=king(b,owner)^flip,d=king(b,24-owner)^flip
  let dist=load<u8>(pawnTable(p)+(c==owner?0:4096)+64*a+d)
  return dist?(c==owner?1:-1)*(825-dist):0
}
