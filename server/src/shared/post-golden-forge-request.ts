/** Closed intents. No client-supplied recipe snapshot, cost, product, score or result. */
export type ForgeRequest={version:1;kind:'forging'|'forge_competition';requestId:string;expectedRevision:number;institutionId:string;runId:string|null}&(
 {op:'start';recipeId:string}|{op:'admit';sourceReceiptId:string}|{op:'register'}|{op:'begin'|'abandon'|'finish'|'claim'}|{op:'work';choiceId:string});
