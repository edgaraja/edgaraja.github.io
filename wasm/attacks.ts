// Shared scratch space per worker. Slots 0..6 hold occupancy and piece masks.
// Slots 64 onward hold 12 rows of attack tables supplied at startup.
@inline function mask(i:i32):u64 { return load<u64>(4096 + i*8) }
@inline export function table(row:i32,s:i32):u64 { return mask(64+64*row+s) }
@inline function first(b:u64,d:i32):i32 {
  return d & 1 ? 63-i32(clz(b)) : i32(ctz(b))
}
@inline function ray(s:i32,d:i32,occ:u64):u64 {
  let line=table(4+d,s), blockers=line & occ
  // The outer corner is an empty continuation for every ray of this sign.
  // Including it as a sentinel removes the data-dependent branch.
  let sentinel=(d&1)?u64(1):(u64(1)<<63)
  return line ^ table(4+d,first(blockers|sentinel,d))
}
@inline export function sliders(s:i32,d:i32,occ:u64):u64 {
  return ray(s,d,occ)|ray(s,d+1,occ)|ray(s,d+2,occ)|ray(s,d+3,occ)
}
export function attacker(s:i32,c:i32,legacy:bool):i32 {
  if (table(c,s)&mask(1)) return 1
  if (table(2,s)&mask(2)) return 2
  let king=table(3,s)&mask(6)
  if (legacy && king) return 6
  let q=mask(5), occ=mask(0)
  let r=sliders(s,0,occ)
  if (legacy && (r&(mask(4)|q))) return 4
  let b=sliders(s,4,occ)
  if (b&mask(3)) return 3
  if (r&mask(4)) return 4
  if ((r|b)&q) return legacy ? 3 : 5
  return king ? 6 : 0
}
export function attacks(c:i32):void {
  for(let s=0;s<64;s++) store<u8>(4224+s,attacker(s,c,true))
}
export function pins(s:i32):i32 {
  let occ=mask(0), n=0
  for(let d=0;d<8;d++){
    let blockers=table(4+d,s)&occ
    if (!blockers) continue
    let p=first(blockers,d)
    if (!(mask(7)&(u64(1)<<p))) continue
    let rest=table(4+d,p)&occ
    if (!rest) continue
    let a=first(rest,d)
    if ((mask(5)|mask(d<4?4:3))&(u64(1)<<a)){
      store<i32>(4224+n*4,p)
      store<u64>(4352+n*8,table(4+d,s)^table(4+d,a))
      n++
    }
  }
  return n
}

