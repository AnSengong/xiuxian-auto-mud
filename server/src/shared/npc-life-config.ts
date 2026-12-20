/** NPC-LIFE-A daily advancement. Keep the approved default; four remains an author decision. */
export const NPC_LIFE_PER_DAY: number = (()=>{
  const n=Number(process.env.NPC_LIFE_PER_DAY);
  return Number.isSafeInteger(n)&&n>=1&&n<=19?n:2;
})();
