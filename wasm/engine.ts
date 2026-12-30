// Static memory layout (bytes). Attack tables below 12K belong to attacks.ts.
// 16K PST, 20K Zobrist, 32K history, 64K position stack, 512K TT.
// The final 64 KiB page holds follow-up and pawn correction history.
// Each 4096-byte frame holds mailbox, masks, hash, then 384 move/score pairs.
import { table, sliders, attacker, attacks, pins } from "./attacks"
export { attacker, attacks, pins }
@external("env","now") declare function now():f64
// A shared hit may order a generated move, never cut off a node.
@external("env","probeMove") declare function probeMove(h:i32):i32
@external("env","publishMove") declare function publishMove(h:i32,m:i32):void
const ROOT=65536, TT=524288, MATE=30000
let nodes=0, stopped=false, limit:f64=0, prior=0, allowed=0
let best=0, answer=0, reply=0, deep=false
let generation=0
let lane=0, hint=0
export function searchLane(index:i32,leader:i32):void {
  lane=index
  hint=leader
}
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
// White-relative tapered material and square values travel with the frame.
@inline function adjust(b:i32,s:i32,p:i32,delta:i32):void {
  let k=p&7,white=(p&24)==8,sign=white?delta:-delta
  let addr=16384+4*(64*k+(s^(white?56:0)))
  store<i32>(b+276,load<i32>(b+276)+sign*load<i16>(addr))
  store<i32>(b+280,load<i32>(b+280)+sign*load<i16>(addr+2))
  let weight=k==5?4:k==4?2:k==2 || k==3?1:0
  store<i32>(b+284,load<i32>(b+284)+delta*weight)
}
function set(b:i32,s:i32,p:i32):void {
  let old=piece(b,s)&31
  if(old){ toggle(b,old,s); adjust(b,s,old,-1) }
  if(p){ toggle(b,p&31,s); adjust(b,s,p,1) }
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
  memory.copy(n,b,268)
  memory.copy(n+276,b+276,12)
    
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
  store<i32>(n+296,m)
  store<i32>(n+292,t)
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
// While checked, every non-king reply must capture the checker or
// interpose. Preserve EP candidates for the normal legality check.
function evasions(b:i32,c:i32):u64 {
  let k=king(b,c),enemy=24-c,o=occ(b),q=bits(b,enemy+5)
  let checkers=(table(c==8?1:0,k)&bits(b,enemy+1))|(table(2,k)&bits(b,enemy+2))|
    (sliders(k,0,o)&(q|bits(b,enemy+4)))|(sliders(k,4,o)&(q|bits(b,enemy+3)))
  if(!checkers || (checkers&(checkers-1))) return 0
  let s=i32(ctz(checkers))
  for(let i=4;i<12;i++){
    let line=table(i,k)
    if(line&checkers) return line^table(i,s)
  }
  return checkers
}
function generate(b:i32,c:i32,captures:bool,checked:bool=false):i32 {
  let own=bits(b,c),enemy=bits(b,24-c),o=own|enemy,src=own,end=b+512
  let ep=load<i32>(b+260)
  let replies=checked?evasions(b,c):u64(-1)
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
    if(checked && k!=6) dest&=replies|(k==1 && ep>=0?bit(ep):u64(0))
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
  let end=generate(b,c,false,attacked(b,king(b,c),24-c)),count:i64=0
  for(let i=b+512;i<end;i+=8)
    if(make(b,c,load<i32>(i))) count+=perft(b+4096,24-c,d-1)
  return count
}
@inline function distance(a:i32,b:i32):i32 {
  return max(abs((a&7)-(b&7)),abs((a>>3)-(b>>3)))
}
// 128 slots per color. Verify both full masks on a hit. King distances
// and blockades depend on other pieces and are computed outside the cache.
function pawnInfo(color:i32,pawns:u64,other:u64):i32 {
  let mix=pawns^(other<<7)^(other>>11)
  mix^=mix>>32
  let index=i32((mix^(mix>>16)^(mix>>8))&127)
  let a=55296+40*(index+(color==8?0:128))
  if(load<u64>(a)==pawns && load<u64>(a+8)==other) return a
  let side=0,mg=0,eg=0,passers:u64=0,src=pawns
  while(src){
    let s=i32(ctz(src)), file=u64(0x0101010101010101)<<(s&7)
    src&=src-1
    let adj=((s&7)?file>>1:u64(0))|((s&7)<7?file<<1:u64(0))
    if(!(pawns&adj)) side-=12
    if(pawns&file&~bit(s)) side-=8
    let rank=(s^(color==8?0:56))>>3
    if(table(color==8?0:1,s)&pawns) side+=3+rank
    let front=color==8?u64(-1)<<((rank+1)*8):u64(-1)>>((rank+1)*8)
    if(!(other&front&(file|adj))){
      mg+=rank*rank
      eg+=rank*rank*3
      passers|=bit(s)
    }
  }
  store<u64>(a,pawns); store<u64>(a+8,other); store<u64>(a+16,passers)
  store<i32>(a+24,side); store<i32>(a+28,mg); store<i32>(a+32,eg)
  return a
}
// Predict systematic evaluation errors for a pawn structure and side.
// Store signed centipawns scaled by 32, separate from the static cache.
@inline function correctionIndex(b:i32,c:i32):i32 {
  let p=bits(b,9)^rotl<u64>(bits(b,17),23)
  return 5259264+(c-8)*2048+2*i32((p*u64(0x9e3779b97f4a7c15))>>51)
}
function evaluate(b:i32,c:i32):i32 {
  let raw=staticEval(b,c)
  if(popcnt(occ(b))<12) return raw
  return raw+i32(load<i16>(correctionIndex(b,c)))/32
}
function updateCorrection(b:i32,c:i32,d:i32,score:i32,alpha:i32,beta:i32):void {
  let a=correctionIndex(b,c),old=i32(load<i16>(a))
  let error=(score-staticEval(b,c))*32
  // A bound teaches nothing when the prediction already satisfies it.
  if((score>=beta && error<=old) || (score<=alpha && error>=old)) return
  let weight=min(d+1,12)
  store<i16>(a,old+(max(-2048,min(2048,error))-old)*weight/128)
}
// Taper the original piece-square tables by remaining material.
function staticEval(b:i32,c:i32):i32 {
  // Static scores depend only on the position and side, never the path.
  let h=key(b), a=5177344+8*(h&8191)
  if(h && load<i32>(a)==h) return load<i32>(a+4)
  let score=computeEvaluation(b,c)
  let sign=c==8?1:-1
  score+=sign*net(b,sign*score)*(popcnt(occ(b))<12?45:50)/100
  store<i32>(a,h); store<i32>(a+4,score)
  return score
}
function computeEvaluation(b:i32,c:i32):i32 {
  let perspective=c==8?1:-1
  let mg=perspective*load<i32>(b+276),eg=perspective*load<i32>(b+280)
  let phase=load<i32>(b+284),o=occ(b),side=0
  for(let color=8;color<=16;color+=8){
    let sign=color==c?1:-1, own=bits(b,color), enemy=24-color
    let pawns=bits(b,color+1), other=bits(b,enemy+1)
    let left=other&u64(0xfefefefefefefefe),right=other&u64(0x7f7f7f7f7f7f7f7f)
    let danger=color==8?(left>>9)|(right>>7):(left<<7)|(right<<9)
    let info=pawnInfo(color,pawns,other)
    side+=sign*load<i32>(info+24)
    mg+=sign*load<i32>(info+28)
    eg+=sign*load<i32>(info+32)
    if(popcnt(bits(b,color+3))>=2) side+=sign*32
    let us=king(b,color),them=king(b,enemy),ring=table(3,them)
    let attackers=0,pressure=0
    let src=(own&~pawns)|load<u64>(info+16)
    while(src){
      let s=i32(ctz(src)), k=piece(b,s)&7
      src&=src-1
      let file=u64(0x0101010101010101)<<(s&7)
      if(k==1){
        let rank=(s^(color==8?0:56))>>3
        let push=s+(color==8?8:-8)
        eg+=sign*rank*(distance(them,push)-distance(us,push))
        if(!(o&bit(push))) eg+=sign*rank*2
      }else if(k<6){
        let moves=targets(s,k,o)&~own
        side+=sign*(i32(popcnt(moves&~danger))-(k<=3?4:7))*(k<=3?4:k==4?2:1)
        let hits=i32(popcnt(moves&ring))
        if(hits){ attackers++; pressure+=hits*(k==5?4:k==4?3:2) }
        mg+=sign*hits*7
        // A pawn-supported minor on a square enemy pawns cannot attack.
        if(k<=3 && !(danger&bit(s)) && (table(color==8?0:1,s)&pawns)){
          let advance=(s^(color==8?0:56))>>3
          if(advance>=3 && advance<=5) side+=sign*(k==2?14:8)
        }
        let threats=moves&bits(b,enemy)&~danger&~other
        if(threats) side+=sign*5
        if(k==4 && !(file&pawns)) side+=sign*((file&other)?10:20)
      }else{
        let shelter=table(3,s)&pawns
        mg+=sign*12*i32(popcnt(shelter))
        if(!(file&pawns)) mg-=sign*((file&other)?9:18)
      }
    }
    if(attackers>=2) mg+=sign*min(75,pressure*attackers*2)
  }
  phase=min(24,phase)
  return side+(mg*phase+eg*(24-phase))/24+8
}
// Two slots per bucket, preferring deeper and exact entries.
@inline function quality(a:i32):i32 {
  if(load<u8>(a+9)!=generation) return 0
  let d=i32(load<u8>(a+8))
  return d && !load<i32>(a+12)?d+2:d
}
function entry(h:i32):i32 {
  let a=TT+((h&131071)<<5)
  if(load<i32>(a)==h) return a
  if(load<i32>(a+16)==h) return a+16
  return quality(a)<=quality(a+16)?a:a+16
}
@inline function history(c:i32,m:i32):i32 { return 32768+(c-8)*1024+(m>>3)*2 }
// Destination-pair continuation history, separated by side. Root and
// synthetic passes have no previous destination.
@inline function continuation(c:i32,prev:i32,m:i32):i32 {
  return 491520+(c-8)*1024+128*prev+2*((m>>3)&63)
}
@inline function value(k:i32):i32 {
  return k==1?100:k==2?320:k==3?330:k==4?500:k==5?930:k==6?20000:0
}
// Least valuable attacker exchange on one square. Removing each source
// exposes slider x-rays. Discard pinned recaptures that expose a slider.
// This is still a heuristic when several equal attackers are available.
function exchange(b:i32,t:i32,c:i32,o:u64,victim:i32):i32 {
  let side=bits(b,c)&o
  let candidates=(table(c==8?0:1,t)&bits(b,c+1))|(table(2,t)&bits(b,c+2))|
    (table(3,t)&bits(b,c+6))|(sliders(t,0,o)&(bits(b,c+4)|bits(b,c+5)))|
    (sliders(t,4,o)&(bits(b,c+3)|bits(b,c+5)))
  candidates&=side
  if(!candidates) return 0
  for(let k=1;k<=6;k++){
    let from=candidates&bits(b,c+k)
    if(!from) continue
    // Ignore recaptures exposing our king to a slider. Keep the contested
    // square occupied and remove its original occupant from attacking masks.
    if(k<6){
      let us=king(b,c), enemy=24-c, alive=o&~bit(t), q=bits(b,enemy+5)
      while(from){
        let after=(o&~(from&-from))|bit(t)
        if(!(((sliders(us,0,after)&(q|bits(b,enemy+4)))|
              (sliders(us,4,after)&(q|bits(b,enemy+3))))&alive)) break
        from&=from-1
      }
      if(!from) continue
    }
    let promotes=k==1 && (t<8 || t>=56)
    let cost=value(promotes?5:k)
    let back=exchange(b,t,24-c,o&~(from&-from),cost)
    return max(0,victim+(promotes?830:0)-back)
  }
  return 0
}
export function see(b:i32,c:i32,m:i32):i32 {
  let f=m>>9,t=(m>>3)&63,k=piece(b,f)&7,o=occ(b)&~bit(f)
  let gain=value(piece(b,t)&7)
  if(k==1 && t==load<i32>(b+260)){ gain=100; o&=~bit(t^8) }
  if(m&7){ k=m&7; gain+=value(k)-100 }
  return gain-exchange(b,t,24-c,o,value(k))
}
// Reward cutoffs and penalize earlier failed quiet replies. Saturating
// updates allow recent evidence to displace old preferences.
@inline function learn(addr:i32,bonus:i32):void {
  let old=i32(load<i16>(addr))
  store<i16>(addr,old+bonus-old*abs(bonus)/8192)
}
// Record how well a move follows our own previous destination in addition
// to its response to the opponent. Passes break this sequence.
@inline function priorTarget(b:i32):i32 {
  return b>ROOT && load<i32>(b+292)>=0 ? load<i32>(b-4096+292) : -1
}
@inline function follow(c:i32,prior:i32,m:i32):i32 {
  return 5242880+(c-8)*1024+128*prior+2*((m>>3)&63)
}
function learnQuiet(b:i32,c:i32,prev:i32,m:i32,bonus:i32):void {
  let earlier=priorTarget(b)
  if(earlier>=0) learn(follow(c,earlier,m),bonus)
  learn(history(c,m),bonus)
  if(prev>=0) learn(continuation(c,prev,m),bonus)
}
function order(b:i32,c:i32,end:i32,pv:i32):void {
  let prev=load<i32>(b+292), earlier=priorTarget(b)
  for(let i=b+512;i<end;i+=8){
    let m=load<i32>(i),v=piece(b,(m>>3)&63)&7,k=piece(b,m>>9)&7
    let score:i32=load<i16>(history(c,m))
    if(v || (m&7)){
      score=50000+100*v-k+200*(m&7)
      if(v && k>v && k<6 && !(m&7) && popcnt(occ(b))>=10){
        let gain=see(b,c,m)
        if(gain<0) score-=60000
        // Tag losing exchanges on the move itself for use after selection.
        if(gain< -100) store<i32>(i,m|65536)
      }
    }
    else if(m==load<i32>(b+272)) score=40000
    else if(prev>=0){
      score+=load<i16>(continuation(c,prev,m))
      if(earlier>=0) score+=i32(load<i16>(follow(c,earlier,m)))/2
    }
    if(m==pv) score=100000
    if(lane){
      // Helpers break otherwise equal scores differently. Preserve the
      // primary search and the relative order of unequal heuristic scores.
      score=score*16+(((m*0x9e3779b1) >>> (lane*3))&15)
      if(b==ROOT && m==hint) score=1700000
    }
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
  // Either side could repeat again, so one repetition after the root is
  // already a draw. This finds perpetual checks at half the depth.
  for(let a=b-8192;a>barrier;a-=8192)
    if(hash(a)==h) return true
  if(barrier==ROOT && load<u8>(507904+(h&16383))){
    for(let j=0;j<prior;j++)
      if(load<i32>(28000+j*4)==h && ++count==2) return true
  }
  let heavy=bits(b,9)|bits(b,17)|bits(b,12)|bits(b,20)|bits(b,13)|bits(b,21)
  return !heavy && popcnt(occ(b))<=3
}
function search(b:i32,c:i32,d:i32,alpha:i32,beta:i32,ply:i32,passed:bool=false):i32 {
  if((++nodes&255)==0 && now()>=limit) stopped=true
  if(stopped || ply>=94) return 0
  if(ply){
    alpha=max(alpha,ply-MATE)
    beta=min(beta,MATE-ply-1)
    if(alpha>=beta) return alpha
  }
  let h=hash(b)
  if(ply && !passed && draw(b,h)) return 0
  if(ply && popcnt(occ(b))==3 && (bits(b,9)|bits(b,17))!=0) return pawnScore(b,c)
  let slot=entry(h),pv=0,start=alpha
  if(load<i32>(slot)==h){
    pv=load<i32>(slot+4)
    // A fail-low node has an upper bound even without a preferred move.
    let storedDepth=load<u8>(slot+9)==generation?i32(load<u8>(slot+8)):0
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
  // Reduce only unpromising scout nodes with no hash move to guide them.
  if(deep && scout && ply && !pv && !check && d>=7 && popcnt(occ(b))>=12) d--
  let selective=scout && !check && ply>0 && d>=1 && d<=3 && popcnt(occ(b))>=12
  let staticScore=selective?evaluate(b,c):0
  if(deep && selective &&
     popcnt(bits(b,c)&~bits(b,c+1))>=3 && staticScore>=beta+130*d) return beta
  // Probe a pass only at non-PV nodes with enough material to avoid
  // typical zugzwangs. Never pass twice or use a probe to announce mate.
  if(!passed && !check && d>=4 && beta==alpha+1 && abs(beta)<29000 &&
     popcnt(bits(b,c)&~bits(b,c+1))>=3 && popcnt(occ(b))>=12 && evaluate(b,c)>=beta){
    let child=b+4096
    memory.copy(child,b,264)
    memory.copy(child+276,b+276,12)
    store<i32>(child+296,-1)
    store<i32>(child+256,key(b)^load<i32>(27048))
    store<i32>(child+260,-1)
    store<i32>(child+264,child)
    store<i32>(child+288,2)
    store<i32>(child+292,-1)
    let probe=-search(child,24-c,d-3-d/5,-beta,1-beta,ply+1,true)
    if(stopped) return 0
    if(probe>=beta && probe<29000) return beta
  }
  // At the horizon a boxed-in king may have no legal move at all.
  // Test king escapes first, then pinned pieces and pawn pushes.
  if(d<=0 && !check && popcnt(bits(b,c))<=3){
    let k=king(b,c), exits=table(3,k)&~bits(b,c), mobile=false
    while(exits){
      let t=i32(ctz(exits))
      exits&=exits-1
      if(!attacked(b,t,24-c)){ mobile=true; break }
    }
    if(!mobile){
      let all=generate(b,c,false)
      for(let i=b+512;i<all;i+=8){
        let m=load<i32>(i)
        if((m>>9)!=k && make(b,c,m)){ mobile=true; break }
      }
      if(!mobile) return 0
    }
  }
  let stand=0
  if(d<=0 && !check){
    stand=evaluate(b,c)
    if(stand>=beta) return stand
    alpha=max(alpha,stand)
  }
  let end=generate(b,c,d<=0 && !check,check)
  let forced=false
  if(check && deep && ply && d>=2 && popcnt(occ(b))>=12 && load<i32>(b+288)<2){
    // Count actual legal evasions before spending a second extension.
    let legalEnd=b+512
    for(let i=b+512;i<end;i+=8){
      let replyMove=load<i32>(i)
      if(!make(b,c,replyMove)) continue
      store<i32>(legalEnd,replyMove)
      legalEnd+=8
    }
    end=legalEnd
    forced=end==b+520
  }
  let shared=ply && !pv && d>=4 ? probeMove(h) : 0
  order(b,c,end,ply?(pv?pv:shared):best)
  // Reserve a second extension for forced evasions. Verify a deep hash move by
  // looking for a competitive alternative at reduced depth first.
  let extended=load<i32>(b+288), singular=0
  if(deep && !extended && ply && d>=8 && popcnt(occ(b))>=12 && pv && !check &&
     load<i32>(slot)==h && load<u8>(slot+9)==generation && i32(load<u8>(slot+8))>=d-2 && load<i32>(slot+12)!=2){
    let threshold=i32(load<i16>(slot+10))-3*d
    if(abs(threshold)<28000){
      singular=pv
      for(let i=b+512;i<end;i+=8){
        let other=load<i32>(i)&65535
        if(other==pv || !make(b,c,other)) continue
        store<i32>(b+4096+288,2)
        let alt=-search(b+4096,24-c,(d-1)/2,-threshold,1-threshold,ply+1)
        if(stopped) return 0
        if(alt>=threshold){ singular=0; break }
      }
    }
  }
  // Store searched quiet moves in the consumed prefix of the move list.
  let legal=0,move=0,tried=b+512
  let margin=staticScore+95+85*d
  let enemyQueen=bits(b,(24-c)+5)
  for(let i=b+512;i<end;i+=8){
    let tagged=pick(i,end),m=tagged&65535
    if(!ply && allowed && !load<u8>(458752+m)) continue
    if(!make(b,c,m)) continue
    // Skip captures that cannot bridge the gap, except checks, EP,
    // promotions, evasions and sparse positions with conversion tactics.
    if(d<=0 && !check && !(m&7) && popcnt(occ(b))>=10){
      let victim=piece(b,(m>>3)&63)&7
      // At shallow scout leaves ignore clearly losing nonchecking exchanges.
      if(victim && (stand+value(victim)+200<alpha ||
          (scout && (tagged&65536)!=0)) &&
         !attacked(b+4096,king(b+4096,24-c),c)) continue
    }
    let quiet=!(m&7) && !piece(b,(m>>3)&63) && ((m>>3)&63)!=load<i32>(b+260)
    // Quiet attacks on the queen often win a tempo for a combination.
    let threat=false
    if(quiet && d>0 && enemyQueen && (selective || d>=3)){
      let kind=piece(b,m>>9)&7,t=(m>>3)&63
      if(kind<5) threat=((kind==1?table(c==8?1:0,t):targets(t,kind,occ(b+4096)))&enemyQueen)!=0
    }
    if(quiet && d>0){
      if(selective && legal && !threat && m!=pv && m!=load<i32>(b+272) &&
         (legal>=4+d*d || margin<=alpha) &&
         !((piece(b,m>>9)&7)==1 && ((((m>>3)&63)^(c==8?0:56))>=40)) &&
         !attacked(b+4096,king(b+4096,24-c),c)) continue
      store<i32>(tried,m)
      tried+=8
    }
    let extend=forced || m==singular || (deep && !extended && check && d>=3 && popcnt(occ(b))>=12 && !scout && ply>0)
    store<i32>(b+4096+288,extended+i32(extend))
    let depth=d-1+i32(extend),score=0
    let before=nodes
    if(legal++==0){
      score=-search(b+4096,24-c,depth,-beta,-alpha,ply+1)
    }else{
      // Reduce late quiet alternatives more aggressively at scout nodes.
      // Any improvement must survive a full-depth re-search.
      let cut=!extend && !threat && d>=3 && legal>(deep?3:4) && quiet && !check && (!deep || m!=load<i32>(b+272)) &&
        !attacked(b+4096,king(b+4096,24-c),c)
      let reduction=0
      if(cut && !deep) reduction=legal>10 && d>=5?2:1
      if(cut && deep){
        reduction=1
        if(d>=4 && (legal>=8 || scout)) reduction++
        if(d>=6 && legal>=12 && scout) reduction++
        if(d>=8 && legal>=20) reduction++
        if(scout && popcnt(occ(b))>=12){
          let merit=i32(load<i16>(history(c,m))), prev=load<i32>(b+292)
          if(prev>=0) merit+=load<i16>(continuation(c,prev,m))
          let earlier=priorTarget(b)
          if(earlier>=0) merit+=i32(load<i16>(follow(c,earlier,m)))/2
          if(merit>1600) reduction--
          if(merit< -2000 && d>=5) reduction=min(d-2,reduction+1)
        }
      }
      score=-search(b+4096,24-c,depth-reduction,-alpha-1,-alpha,ply+1)
      if(reduction && score>alpha) score=-search(b+4096,24-c,depth,-alpha-1,-alpha,ply+1)
      if(score>alpha && score<beta) score=-search(b+4096,24-c,depth,-beta,-alpha,ply+1)
    }
    if(stopped) return 0
    // The completed root pass owns bytes 30012..32063. Exclude retries
    // from the per-move load used to partition the next iteration.
    if(!ply && legal<=256){
      store<i32>(30012,legal)
      store<i32>(30008+8*legal,m)
      store<i32>(30012+8*legal,nodes-before)
    }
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
          let prev=load<i32>(b+292), bonus=min(1500,18*d*d)
          if(popcnt(occ(b))<12){
            let a=history(c,m)
            store<i16>(a,min(30000,load<i16>(a)+d*d))
            if(prev>=0){
              let addr=continuation(c,prev,m)
              store<i16>(addr,min(6000,load<i16>(addr)+d*d))
            }
            break
          }
          learnQuiet(b,c,prev,m,bonus)
          for(let j=b+512;j<tried-8;j+=8)
            learnQuiet(b,c,prev,load<i32>(j),-bonus/2)
        }
        break
      }
    }
  }
  if(!legal && (check || d>0)) return check?ply-MATE:0
  if(ply && d>0 && !passed && !check && abs(alpha)<28000 && popcnt(occ(b))>=12 &&
     (!move || (!(move&7) && !piece(b,(move>>3)&63) && ((move>>3)&63)!=load<i32>(b+260))))
    updateCorrection(b,c,d,alpha,start,beta)
  if(ply && d>0 && (move || (d>=4 && popcnt(occ(b))>=12))){
    slot=entry(h)
    if(load<i32>(slot)==h && load<u8>(slot+9)==generation && i32(load<u8>(slot+8))>d && (!move || alpha>=beta)) return alpha
    if(move || load<i32>(slot)!=h || popcnt(occ(b))<12) store<i32>(slot+4,move)
    if(move && d>=4) publishMove(h,move)
    store<i32>(slot,h)
    store<u8>(slot+8,d); store<u8>(slot+9,generation)
    store<i16>(slot+10,alpha>29000?alpha+ply:alpha< -29000?alpha-ply:alpha)
    store<i32>(slot+12,alpha>=beta?1:alpha<=start?2:0)
  }
  return alpha
}
export function clearSearch():void {
  memory.fill(TT,0,4194304)
  memory.fill(5177344,0,65536)
  generation=0
}
export function init(c:i32,ep:i32,count:i32,subset:i32):void {
  memory.fill(ROOT+64,0,200)
  memory.fill(ROOT+276,0,12)
  memory.fill(ROOT+316,0,132)
  store<i32>(ROOT+296,0)
  let men=0
  for(let s=0;s<64;s++) men+=i32((piece(ROOT,s)&31)!=0)
  weights=men<12?ENDGAME:MIDGAME
  for(let s=0;s<64;s++){
    let p=piece(ROOT,s)&31
    if(p){ toggle(ROOT,p,s); adjust(ROOT,s,p,1); updateNet(ROOT,s,p,1) }
  }
  store<i32>(ROOT+256,key(ROOT)^rights(ROOT)^(c==16?load<i32>(27048):0))
  store<i32>(ROOT+260,ep)
  store<i32>(ROOT+264,ROOT)
  store<i32>(ROOT+288,0)
  store<i32>(ROOT+292,-1)
  memory.fill(5242880,0,49152)
  memory.fill(491520,0,16384)
  prior=count; allowed=subset; best=0; nodes=0
  lane=0; hint=0
  memory.fill(507904,0,16384)
  for(let i=0;i<count;i++) store<u8>(507904+(load<i32>(28000+4*i)&16383),1)
  memory.fill(32768,0,16384)
  // Previous searches can suggest moves, never bounds or singular extensions.
  if(++generation>255){ memory.fill(TT,0,4194304); generation=1 }
  for(let i=0;i<96;i++) store<i32>(ROOT+i*4096+272,0)
}
export function iterate(c:i32,d:i32,deadline:f64):i32 {
  return iterateBound(c,d,deadline,-31000)
}
// A trailing worker needs an exact result only above the shared floor.
// -1 reports an upper bound, 0 an interruption, and a positive ID a move.
export function iterateBound(c:i32,d:i32,deadline:f64,floor:i32):i32 {
  limit=deadline; stopped=false; answer=0; reply=0
  // Start near the last completed score, retrying outside the window
  // before exposing a move or score to the coordinator.
  let center=load<i32>(30004)
  deep=d>=8
  let narrow=deep && best!=0 && abs(center)<29000
  let lo=narrow?max(floor,center-32):floor
  let hi=narrow?max(lo+32,center+32):31000
  let score=search(ROOT,c,d,lo,hi,0)
  if(!stopped && ((score<=lo && lo>floor) || score>=hi)){
    if(answer) best=answer
    answer=0; reply=0
    score=search(ROOT,c,d,floor,31000,0)
  }
  store<i32>(30000,nodes)
  if(stopped) return 0
  if(score<=floor && floor> -31000) return -1
  if(!answer) return 0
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

// Weights for 12 or more pieces, and a separate set for 4 to 11 pieces.
const MIDGAME=5308416, ENDGAME=5373952
let weights=MIDGAME
// Frame bytes 316..447 hold signed material and two 32-unit vectors.
@inline function updateNet(b:i32,s:i32,p:i32,d:i32):void {
  let k=((p&7)-1)*64
  let a=weights+64*(k+s+(p>=16?384:0))
  let r=weights+64*(k+(s^56)+(p>=16?0:384))
  if((p&7)!=6) store<i32>(b+316,load<i32>(b+316)+(p>=16?-d:d)*value(p&7))
  for(let i=0;i<64;i+=16){
    let l=v128.load(b+320+i),h=v128.load(b+384+i)
    let x=v128.load(a+i),y=v128.load(r+i)
    v128.store(b+320+i,d>0?i16x8.add(l,x):i16x8.sub(l,x))
    v128.store(b+384+i,d>0?i16x8.add(h,y):i16x8.sub(h,y))
  }
}
// The output head depends on the current count, including after captures.
export function net(b:i32,whiteScore:i32):i32 {
  let count=i32(popcnt(occ(b)))
  if(count<4) return 0
  ensureNet(b)
  let head=count<12?ENDGAME+49152+64*((count-4)>>1):MIDGAME+49152+64*min(3,(count-12)/5)
  let cap=count<12?600:160
  let v=i32x4.splat(0),zero=i16x8.splat(0)
  for(let i=0;i<64;i+=16){
    let l=i16x8.max_s(v128.load(b+320+i),zero)
    let r=i16x8.max_s(v128.load(b+384+i),zero)
    v=i32x4.add(v,i32x4.dot_i16x8_s(i16x8.sub(l,r),v128.load(head+i)))
  }
  let z=i32x4.extract_lane(v,0)+i32x4.extract_lane(v,1)+i32x4.extract_lane(v,2)+i32x4.extract_lane(v,3)
  return max(-cap,min(cap,z/8192-(whiteScore-load<i32>(b+316))/4))
}
export function raw(c:i32):i32 {
  memory.fill(ROOT+64,0,200)
  memory.fill(ROOT+276,0,12)
  memory.fill(ROOT+316,0,132)
  store<i32>(ROOT+296,0)
  let men=0
  for(let s=0;s<64;s++) men+=i32((piece(ROOT,s)&31)!=0)
  weights=men<12?ENDGAME:MIDGAME
  for(let s=0;s<64;s++){
    let p=piece(ROOT,s)&31
    if(p){ toggle(ROOT,p,s); adjust(ROOT,s,p,1); updateNet(ROOT,s,p,1) }
  }
  return computeEvaluation(ROOT,c)
}
export function step(b:i32,c:i32,m:i32):bool {let ok=make(b,c,m); if(ok) ensureNet(b+4096); return ok}

@inline function feature(p:i32,s:i32):i32 {
  return weights+64*(((p&7)-1)*64+s+(p>=16?384:0))
}
function pushNet(b:i32,n:i32,f:i32,t:i32,p:i32,m:i32):void {
  let victim=piece(b,t)&31
  let small=popcnt(occ(n))<12
  weights=small?ENDGAME:MIDGAME
  if(small!=(popcnt(occ(b))<12) || (m&7) || ((p&7)==6 && abs(f-t)==2) || ((p&7)==1 && t==load<i32>(b+260))){
    memory.fill(n+316,0,132)
    let pieces=occ(n)
    while(pieces){
      let sq=i32(ctz(pieces))
      updateNet(n,sq,piece(n,sq)&31,1)
      pieces&=pieces-1
    }
    return
  }
  store<i32>(n+316,load<i32>(b+316)+(victim>=16?1:-1)*value(victim&7))
  // Accumulate parent + destination - source - optional capture in registers.
  let src=feature(p,f),dest=feature(p,t)
  let mirror=feature(p^24,f^56),target=feature(p^24,t^56)
  if(victim){
    let a=feature(victim,t),r=feature(victim^24,t^56)
    v128.store(n+320,i16x8.sub(i16x8.add(v128.load(b+320),i16x8.sub(v128.load(dest+0),v128.load(src+0))),v128.load(a+0)))
    v128.store(n+336,i16x8.sub(i16x8.add(v128.load(b+336),i16x8.sub(v128.load(dest+16),v128.load(src+16))),v128.load(a+16)))
    v128.store(n+352,i16x8.sub(i16x8.add(v128.load(b+352),i16x8.sub(v128.load(dest+32),v128.load(src+32))),v128.load(a+32)))
    v128.store(n+368,i16x8.sub(i16x8.add(v128.load(b+368),i16x8.sub(v128.load(dest+48),v128.load(src+48))),v128.load(a+48)))
    v128.store(n+384,i16x8.sub(i16x8.add(v128.load(b+384),i16x8.sub(v128.load(target+0),v128.load(mirror+0))),v128.load(r+0)))
    v128.store(n+400,i16x8.sub(i16x8.add(v128.load(b+400),i16x8.sub(v128.load(target+16),v128.load(mirror+16))),v128.load(r+16)))
    v128.store(n+416,i16x8.sub(i16x8.add(v128.load(b+416),i16x8.sub(v128.load(target+32),v128.load(mirror+32))),v128.load(r+32)))
    v128.store(n+432,i16x8.sub(i16x8.add(v128.load(b+432),i16x8.sub(v128.load(target+48),v128.load(mirror+48))),v128.load(r+48)))
  }else{
    v128.store(n+320,i16x8.add(v128.load(b+320),i16x8.sub(v128.load(dest+0),v128.load(src+0))))
    v128.store(n+336,i16x8.add(v128.load(b+336),i16x8.sub(v128.load(dest+16),v128.load(src+16))))
    v128.store(n+352,i16x8.add(v128.load(b+352),i16x8.sub(v128.load(dest+32),v128.load(src+32))))
    v128.store(n+368,i16x8.add(v128.load(b+368),i16x8.sub(v128.load(dest+48),v128.load(src+48))))
    v128.store(n+384,i16x8.add(v128.load(b+384),i16x8.sub(v128.load(target+0),v128.load(mirror+0))))
    v128.store(n+400,i16x8.add(v128.load(b+400),i16x8.sub(v128.load(target+16),v128.load(mirror+16))))
    v128.store(n+416,i16x8.add(v128.load(b+416),i16x8.sub(v128.load(target+32),v128.load(mirror+32))))
    v128.store(n+432,i16x8.add(v128.load(b+432),i16x8.sub(v128.load(target+48),v128.load(mirror+48))))
  }
}

// A move can be pruned or hit the static cache without needing the network.
// Dirty frames refer only to their still-active parent on the search stack.
function ensureNet(n:i32):void {
  let m=load<i32>(n+296)
  if(!m) return
  let b=n-4096
  if(load<i32>(b+296)) ensureNet(b)
  if(m<0) memory.copy(n+316,b+316,132)
  else pushNet(b,n,m>>9,(m>>3)&63,piece(b,m>>9)&31,m)
  store<i32>(n+296,0)
}
