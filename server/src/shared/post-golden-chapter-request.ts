/** 第四章/第五章「章节支援」请求体：带 requestId 与 expectedRevision 的版本化幂等信封。 */
export type ChapterSupportKind='ch4_origin'|'ch4_escort'|'ch4_supply'|'ch4_hidden'|'ch5_origin'|'ch5_world'|'ch5_hidden';
export interface ChapterRequest {version:1;kind:'chapter_support';requestId:string;expectedRevision:number;institutionId:string;sourceReceiptId:string;supportKind:ChapterSupportKind}
