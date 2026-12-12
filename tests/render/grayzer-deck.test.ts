import { expect, test } from "bun:test";
import { FramePacket } from "../../client/core/render/packet.ts";
import { DECK_RUNS, deckEnd, deckUniform, registerDeck } from "../../client/core/render/deck-pose.ts";

test("interleaved houses and carriers keep their own transforms beyond a single uniform array",()=>{
  const p=new FramePacket(), ids=Uint32Array.from({length:71},(_,i)=>i%3);
  p.deckSlots.set(5,ids);
  for(const id of [1,2]){
    registerDeck(p,id);
    p.deckPose.get(id)![13]=id;
  }
  const data=new Float32Array(16*DECK_RUNS);
  for(let i=2;i<ids.length;){
    const end=deckEnd(p,5,i,ids.length);
    expect(end).toBeGreaterThan(i);
    deckUniform(p,5,i,end-i,data);
    for(let j=i;j<end;j++){
      let height=0;
      for(let a=0;a<data.length;a+=16)if(j-i>=data[a+3]!&&j-i<data[a+7]!)height=data[a+13]!;
      expect(height).toBe(ids[j]!);
    }
    i=end;
  }
});
