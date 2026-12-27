import { parseCompanionOffer, parseCompanionContext } from '../../domain/pledge-state.ts';
import { parsePlayerStatuses } from '../../domain/status.ts';
import { parseWeights } from '../../domain/personality.ts';
import { partyIdValid } from '../../domain/actions/party.ts';
import { VISITOR_ACTIVITY_CONFIGS, VISITOR_BATTLE_KIND } from '../../domain/data/ch3-visitor.ts';
import { parseVisitorBattle } from '../../domain/visitor-spar.ts';
import {PrivateWorldInstanceRepository} from './private-world-instance-repo.ts';
import { preflightPlayerCultivation } from '../../domain/cultivation/player-migration.ts';
import { playerStage } from '../../domain/cultivation/player-stage.ts';
import { cultivationName, parseCultivationStage } from '../../domain/cultivation/stage.ts';
import { parseItemStacks } from '../../domain/quest-items.ts';
import { parseQuestArchive } from '../../domain/quest-capacity.ts';
import { parsePlayerDemographics } from '../../domain/data/player-demographics.ts';
import { parsePlayerAgeRecord } from '../../domain/age-lifespan.ts';
import { parsePeerResultSaid } from '../../domain/sect-peer-display.ts';
import { parsePeerInteraction } from '../../domain/sect-peer-interaction.ts';
/**
 * Player Repository —— 玩家数据的唯一落库出口。
 * 业务代码禁止裸写 SQL；本文件负责 Player <-> 数据行的双向映射。
 */
import { getDb } from '../driver.ts';
import { deletePairMemoryForPlayer } from './pair-memory-repo.ts';
import { deleteRealmAiTextForPlayer } from './realm-ai-text-repo.ts';
import { listHeads as listPrivateCreationHeads } from './private-creation-repo.ts';
import { parseJourney, parseStamina } from '../../domain/stamina.ts';
import { parseFlyingSword } from '../../domain/flying-sword.ts';
import { parseBattleRecord } from '../../domain/battle/session.ts';
import { parseSecretRealmFlags } from '../../domain/secret-realm/parse.ts';
import { parseBoardFlags } from '../../domain/commission-board.ts';
import { parseBattleCarry } from '../../domain/battle/attributes.ts';
import type { Player, ItemStack, PlayerFlags, RealmView, EquipSlot, PendingEncounter, Fate } from '../../domain/types.ts';
import { EQUIP_SLOTS } from '../../domain/types.ts';
import { REALMS, LOCATIONS } from '../../domain/world-data.ts';
import { findAnchorFallbackForLocation } from './dynamic-map-repo.ts';
/* ★ M5-F（T-065）：动态任务簿的**唯一解析口径**在 domain 层（`parseQuestLog`）。
   repo 只负责"把它登记进读取白名单"，**不自己解析**那段 JSON —— 否则这里会变成
   第二套形状校验，与 domain 的口径迟早漂移。 */
import { parseQuestLog } from '../../domain/quest-proposal.ts';
/* ★ M5-F（T-067）：玩家正式知识的**唯一解析口径**在 domain 层（`parsePlayerKnowledge`）——
   repo 只把它登记进读取白名单，**不自己解析**（否则这里会长出第二套形状校验）。 */
import { parsePlayerKnowledge } from '../../domain/mainline.ts';
import { parseChapter1 } from '../../domain/chapter1.ts';
import { parseChapter2 } from '../../domain/chapter2.ts';
import { parseMainArt, ensureMainArt } from '../../domain/data/gongfa.ts';
import { parseFoundation, captureFoundation } from '../../domain/data/foundation.ts';
import { parseGoldenRecord } from '../../domain/cultivation/golden-record.ts';
import { parseSparRecord } from '../../domain/spar-record.ts';
import { migrateRealmExperiences } from '../../domain/realm-records.ts';
import { ensureCultivationBirth } from '../../domain/breakthrough.ts';
import { parseOfferFlag, parseDayMap, parseAcceptedMap } from '../../domain/offer.ts';
import { parseLifeFlags } from '../../domain/npc-life.ts';
import { parseChatMemo } from '../../domain/chat-memo.ts';
/* ★ 首期地图认知：解析口径在 domain（`parseMapKnowledge`）—— repo 只登记进读取白名单，
   不自己解析那段 JSON（否则这里会长出第二套形状校验）。 */
import { parseMapKnowledge } from '../../domain/map-cognition.ts';

function toInt(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}
function storedAdvancedStage(json: unknown): Player['cultivation'] {
  if (typeof json !== 'string') return undefined;
  try {
    const stage = parseCultivationStage(JSON.parse(json));
    return stage && !['mortal', 'qi'].includes(stage.realmId) ? stage : undefined;
  } catch { return undefined; }
}

function toStr(v: unknown, dft = ''): string {
  return typeof v === 'string' ? v : dft;
}

/** 数据行 -> Player 对象 */
/** T-095：`flags.heardTopic` 的读取校验 —— 只留"非空键 → 正整数"；一条都不剩 ⇒ `null`（不写这个键） */
function heardTopicOf(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (k !== '' && typeof n === 'number' && Number.isInteger(n) && n > 0) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

/** ★ T-121：待选奇遇的读取校验 —— 形状不对就当没有（宁可丢掉一次奇遇，也不让坏值卡住玩家） */
function pendingEncounterOf(v: unknown): PendingEncounter | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o['id'] !== 'string' || !o['id'] || typeof o['loc'] !== 'string' || !o['loc']) return null;
  if (typeof o['tick'] !== 'number' || !Number.isInteger(o['tick']) || o['tick'] < 0) return null;
  return { id: o['id'], loc: o['loc'], tick: o['tick'] };
}

/** ★ T-121：奇遇冷却账 —— 只留"非空键 → 非负整数世界日"；一条都不剩 ⇒ `null` */
function encounterSeenOf(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (k !== '' && typeof n === 'number' && Number.isInteger(n) && n >= 0) out[k] = n;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * ★ T-165：入世小传的读取校验 —— 三个字段**都是非空字符串**才收（形状不对 ⇒ `null`，
 * 宁可丢掉展示，也不让半个坏值流到前端）。
 */
function birthOf(v: unknown): { bio: string; appearance: string; catchphrase: string } | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const bio = typeof o['bio'] === 'string' && o['bio'] !== '' ? o['bio'] : null;
  const appearance = typeof o['appearance'] === 'string' && o['appearance'] !== '' ? o['appearance'] : null;
  const catchphrase = typeof o['catchphrase'] === 'string' && o['catchphrase'] !== '' ? o['catchphrase'] : null;
  if (!bio || !appearance || !catchphrase) return null;
  return { bio, appearance, catchphrase };
}

/**
 * ★ T-166：命格的读取校验 —— 四项都是 **1~100 的整数**、`grade` 是非空字符串才收。
 *
 * 刻意**不**把 `grade` 限死在闭集里：将来调档名时老存档仍读得出来；
 * 影子模式下它不进任何规则，宽松一点无害（形状不对仍整块丢弃）。
 */
function fateOf(v: unknown): Fate | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const num = (x: unknown): number | null =>
    typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 100 ? x : null;
  const insight = num(o['insight']);
  const resolve = num(o['resolve']);
  const sense = num(o['sense']);
  const luck = num(o['luck']);
  const grade = typeof o['grade'] === 'string' && o['grade'] !== '' ? o['grade'] : null;
  if (insight === null || resolve === null || sense === null || luck === null || !grade) return null;
  return { insight, resolve, sense, luck, grade };
}

function rowToPlayer(row: Record<string, unknown>): Player {
  const cultivation = preflightPlayerCultivation(row);
  if (!cultivation.ok) throw new Error('player_cultivation_' + cultivation.reason);
  let items: ItemStack[] = [];
  let flags: PlayerFlags = { met: {}, talked: {} };
  let visited: Record<string, number> = {};
  let arts: string[] = [];
  let quests: Record<string, number> = {};
  try { items = parseItemStacks(JSON.parse(toStr(row['items'], '[]'))); } catch { items = []; }
  try { visited = JSON.parse(toStr(row['visited'], '{}')) as Record<string, number>; } catch { visited = {}; }
  /* M3（T-014）：下面三列对存量行是 '[]' / '{}'，解析失败或字段缺失都要能兜底 */
  try {
    const a = JSON.parse(toStr(row['arts'], '[]')) as unknown;
    arts = Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [];
  } catch { arts = []; }
  try {
    quests = JSON.parse(toStr(row['quests'], '{}')) as Record<string, number>;
  } catch { quests = {}; }
  /* equip 要按槽位逐个补齐：存量行的 '{}' 解析出来是空对象，
     缺槽位会让下游 `p.equip[slot]` 读到 undefined 而不是 null。 */
  const equip: Record<EquipSlot, string | null> = { weapon: null, armor: null, accessory: null, treasure: null };
  try {
    const e = JSON.parse(toStr(row['equip'], '{}')) as Partial<Record<EquipSlot, string | null>>;
    for (const s of EQUIP_SLOTS) {
      const v = e[s];
      equip[s] = typeof v === 'string' ? v : null;
    }
  } catch { /* 保持默认的空槽 */ }
  try {
    const f = JSON.parse(toStr(row['flags'], '{}')) as Partial<PlayerFlags>;
    /* M5-F（T-065）：动态任务簿。库里的值**不可信** ⇒ 一律先过解析器
       （逐条校验 + 坏条目丢弃 + 上界收敛），且**空列表不写这个键**
       ——"还没有动态任务"与"有但是空的"在语义与字节上都不该是同一件事。 */
    const questLog = parseQuestLog((f as { questLog?: unknown }).questLog)
      .filter(q=>!q.pledge||q.pledge.playerId===toStr(row['id']));
    /* M5-F（T-067）：玩家正式知识。同一条纪律 —— 库里的值不可信，
       一律先过 domain 的解析器（逐条校验 + 坏条目丢弃 + 上界收敛 + 排序列化）。 */
    const knowledge = parsePlayerKnowledge((f as { knowledge?: unknown }).knowledge);
    /* ★ T-151：只解析一次（原来在展开表达式里调了两次 —— 同一个值解析两遍，纯浪费） */
    const chapter1 = parseChapter1(f.chapter1);
    const chapter2 = parseChapter2(f.chapter2);
    const chapter4 = Object.hasOwn(f, 'chapter4') ? f.chapter4 : undefined;
    const mapKnowledge = parseMapKnowledge(f.mapKnowledge);
    flags = {
      ...(Object.hasOwn(f,'pgxWorkflows')?{pgxWorkflows:structuredClone(f.pgxWorkflows)}:{}),
      ...(Object.hasOwn(f,'pgxForge')?{pgxForge:structuredClone(f.pgxForge)}:{}),
      ...(partyIdValid(f.partyId) ? { partyId: f.partyId } : {}),
      // Preserve even invalid records; the alchemy rule parser fails closed without erasing old saves.
      ...(f.alchemy !== undefined ? { alchemy: f.alchemy } : {}),
      ...(parseCompanionOffer(f.pendingCompanionOffer) ? {pendingCompanionOffer:parseCompanionOffer(f.pendingCompanionOffer)!} : {}),
      ...(parseCompanionContext(f.companionContext) ? {companionContext:parseCompanionContext(f.companionContext)!} : {}),
      ...(f.visitorActivities !== undefined ? { visitorActivities: f.visitorActivities } : {}),
      ...(f.visitorRecovery !== undefined ? { visitorRecovery: f.visitorRecovery } : f.battle?.kind === VISITOR_BATTLE_KIND && !parseBattleRecord(f.battle) ? { visitorRecovery: f.battle } : {}),
      met: f.met ?? {},
      talked: f.talked ?? {},
      ...(f.taught !== undefined ? { taught: f.taught } : {}),
      ...(parseMainArt(f.mainArt, arts) ? { mainArt: parseMainArt(f.mainArt, arts) } : {}),
      ...(chapter1 ? { chapter1 } : {}),
      ...(chapter2 ? { chapter2 } : {}),
      ...(Object.hasOwn(f, 'chapter4') ? { chapter4 } : {}),
      ...(Object.hasOwn(f, 'chapter5') ? { chapter5: f.chapter5 } : {}),
      ...(Object.hasOwn(f, 'storyBridge') ? { storyBridge: f.storyBridge } : {}),
      ...(Object.hasOwn(f, 'sideThread') ? { sideThread: f.sideThread } : {}),
      ...(Object.hasOwn(f, 'chapterCoupling') ? { chapterCoupling: f.chapterCoupling } : {}),
      ...(parseFoundation(f.foundation) ? { foundation: parseFoundation(f.foundation)! } : {}),
      ...(parseGoldenRecord(f.goldenCore) ? { goldenCore: parseGoldenRecord(f.goldenCore)! } : {}),
      ...(Object.hasOwn(f, 'expandedCultivation') ? { expandedCultivation: f.expandedCultivation } : {}),
      ...(parseSparRecord(f.spar) ? { spar: parseSparRecord(f.spar)! } : {}),
      ...(f.sparMirrorOff === true ? { sparMirrorOff: true } : {}),
      ...(f.limubai !== undefined ? { limubai: f.limubai } : {}),
      /*
       * ⚠️ T-028 删掉了 `limuLeft` / `limubaiPatience` 两条 —— 它们是世界状态的
       * **派生副本**（权威分别在 `world_npcs` 的 `departed` / `patience` 列），
       * 服务端零读取，却会随世界时钟推进而与权威值漂移。
       * 存量档里这两个键**留着不读就等于没写进去**：下次 `savePlayer` 覆盖 flags 时自然消失，
       * 不需要任何迁移（也是"删字段不必动 schema"的一个实例）。
       * `limuSecret` 保留：它是玩家私有知识，不是副本（见 types.ts 的 PlayerFlags）。
       */
      ...(f.limuSecret !== undefined ? { limuSecret: f.limuSecret } : {}),
      /* T-035：繁荣度防刷的世界日标记。**读取白名单必须同步登记** ——
         这里不是展开 `f` 而是逐字段手工重建，漏一行就是"写进去了、读回来没了"，
         而症状是"防刷莫名失效"，最难查的那类。 */
      ...(f.tradeDay !== undefined ? { tradeDay: f.tradeDay } : {}),
      /* T-095：话题台词"只说一次"的账（同上 —— 漏登记 = 重启后同一句话题台词再说一遍）。
         库里的值不可信：只收"npcId → 正整数事件 id"。 */
      ...(heardTopicOf(f.heardTopic) ? { heardTopic: heardTopicOf(f.heardTopic)! } : {}),
      /* ★ T-228：对话摘要（同上 —— 漏登记 = 重启后 NPC 把上回聊过的全忘了）。库里的值不可信：闭集键 + 上限收敛。 */
      ...(parseChatMemo(f.chatMemo) ? { chatMemo: parseChatMemo(f.chatMemo)! } : {}),
      /* ★ 首期地图认知（同上 —— 漏登记 = 重启后走通的路与看过的名字全忘）。
         ⚠️ 位置刻意排在 questLog **之前**：认知常由"任务推进 / 移动"先落（`m5f` 的整档往返按字节比对这个顺序）。 */
      ...(mapKnowledge ? { mapKnowledge } : {}),
      /* T-065：动态任务簿（读取白名单必须同步登记 —— 漏了就是"重启后任务凭空消失"）。 */
      ...(questLog.length ? { questLog } : {}),
      ...(parseQuestArchive(f.questArchive, f.questLog).length ? { questArchive: parseQuestArchive(f.questArchive, f.questLog) } : {}),
      ...(parsePeerResultSaid(f.peerResultSaid) ? { peerResultSaid:parsePeerResultSaid(f.peerResultSaid)! } : {}),
      ...(parsePeerInteraction(f.peerInteraction,String(row['id'])) ? { peerInteraction:parsePeerInteraction(f.peerInteraction,String(row['id']))! } : {}),
      /* T-067：玩家正式知识（同上 —— 漏登记 = 主线 Hook 判据在重启后集体失效）。 */
      ...(knowledge.length ? { knowledge } : {}),
      /* ★ T-121：奇遇三件（同上 —— 漏登记 = 重启后待选的奇遇消失 / 每日一次与冷却失效）。 */
      ...(pendingEncounterOf(f.encounter) ? { encounter: pendingEncounterOf(f.encounter)! } : {}),
      /* ★ T-165：入世小传（同上 —— 漏登记 = 重启后展示消失）。 */
      ...(birthOf(f.birth) ? { birth: birthOf(f.birth)! } : {}),
      ...(parsePlayerDemographics(f.demographics) ? { demographics: parsePlayerDemographics(f.demographics)! } : {}),
      /* ★ T-166：命格（影子模式；同上 —— 漏登记 = 重启后读不到）。 */
      ...(fateOf(f.fate) ? { fate: fateOf(f.fate)! } : {}),
      /* 独立项目：持久状态 / 五维性情权重 / 骨龄寿元 / Phase2 休眠占位（读档白名单必须同步登记） */
      ...(parsePlayerStatuses(f.statuses) ? { statuses: parsePlayerStatuses(f.statuses)! } : {}),
      ...(parseWeights(f.personalityWeights) ? { personalityWeights: parseWeights(f.personalityWeights)! } : {}),
      ...(parsePlayerAgeRecord(f.ageRecord) ? { ageRecord: parsePlayerAgeRecord(f.ageRecord)! } : {}),
      ...(f.dormant !== undefined && f.dormant !== null && typeof f.dormant === 'object' && !Array.isArray(f.dormant)
        ? { dormant: structuredClone(f.dormant) } : {}),
      ...(typeof f.encounterDay === 'number' && Number.isInteger(f.encounterDay) && f.encounterDay >= 0
        ? { encounterDay: f.encounterDay } : {}),
      /* ★ T-175：奇遇的真实时间间隔（同上 —— 漏登记 = 重启后间隔失效） */
      ...(typeof f.encounterAt === 'number' && Number.isFinite(f.encounterAt) && f.encounterAt >= 0
        ? { encounterAt: f.encounterAt } : {}),
      ...(encounterSeenOf(f.encounterSeen) ? { encounterSeen: encounterSeenOf(f.encounterSeen)! } : {}),
      /* ★ T-174a / T-174d：精力与在路上的行程（同上 —— 漏登记 = 重启后精力回满、路走一半凭空消失）。
         库里的值不可信：一律过 domain 的解析器，坏值丢弃（精力没有记录 ⇒ 视为满格）。 */
      ...(parseStamina(f.stamina, toInt(row['realm']), cultivation.stage) ? { stamina: parseStamina(f.stamina, toInt(row['realm']), cultivation.stage)! } : {}),
      ...(parseJourney(f.journey) ? { journey: parseJourney(f.journey)! } : {}),
      /* ★ FLYING-SWORD-01：御剑术层次与飞剑耐久（同上 —— 漏登记 = 重启后会的御剑术凭空消失、坏剑变新）。坏值只丢坏的那条。 */
      ...(parseFlyingSword(f.flyingSword) ? { flyingSword: parseFlyingSword(f.flyingSword)! } : {}),
      /* ★ C2-91 / D-285：进行中的战斗（同上 —— 漏登记 = 重启后战斗凭空消失、打一半的符箓白扣）。坏值整条丢弃。 */
      ...(parseBattleRecord(f.battle) ? { battle: parseBattleRecord(f.battle)! } : {}),
      /* ★ C2-80 / D-M3P-01：秘境实例与每日次数（同上 —— 漏登记 = 重启后秘境凭空消失、次数重置）。坏值整条丢弃。 */
      ...(parseSecretRealmFlags(f.secretRealm) ? { secretRealm: parseSecretRealmFlags(f.secretRealm)! } : {}),
      /* ★ 委托告示栏进度（同上 —— 漏登记 = 重启后在办的告示凭空消失）。坏值逐项丢弃。 */
      ...(parseBoardFlags(f.board) ? { board: parseBoardFlags(f.board)! } : {}),
      ...(parseBattleCarry(f.battleCarry) ? { battleCarry: parseBattleCarry(f.battleCarry)! } : {}),
      ...(f.battleMode === 'auto' || f.battleMode === 'manual' ? { battleMode: f.battleMode } : {}),
      /* ★ D-COMBAT-DEPTH-01：首战教学待办（同上 —— 漏登记 = 重启后新号的首战教学凭空消失） */
      ...(f.battleTeach === true ? { battleTeach: true } : {}),
      ...(Number.isSafeInteger(f.tradeRevision) && f.tradeRevision! >= 0 ? { tradeRevision: f.tradeRevision! } : {}),
      ...(f.eliteSight && typeof f.eliteSight.key === 'string' && typeof f.eliteSight.loc === 'string' ? { eliteSight: { key: f.eliteSight.key, loc: f.eliteSight.loc } } : {}),
      /* ★ T-181：近况听到第几拍 / 上次见面 / 入宗后见过（同上 —— 漏登记 = 重启后同一拍近况再说一遍、「这两天没见」失灵）。 */
      ...(parseLifeFlags(f.life) ? { life: parseLifeFlags(f.life)! } : {}),
      /* ★ T-196：选择卡三件（同上 —— 漏登记 = 重启后卡片消失 / 「再说吧」当天又弹 / 应下的支线不认）。 */
      ...(parseOfferFlag(f.offer) ? { offer: parseOfferFlag(f.offer)! } : {}),
      ...(parseDayMap(f.offerLater) ? { offerLater: parseDayMap(f.offerLater)! } : {}),
      ...(parseAcceptedMap(f.sideAccepted) ? { sideAccepted: parseAcceptedMap(f.sideAccepted)! } : {})
    };
  } catch {
    flags = { met: {}, talked: {} };
  }

  const player: Player = {
    ...(cultivation.stage.realmId !== 'mortal' && cultivation.stage.realmId !== 'qi' ? { cultivation: cultivation.stage } : {}),
    id: toStr(row['id']),
    token: toStr(row['token']),
    /* ★ T-159：邮箱（规范化小写）。NULL / 空串 ⇒ **不写这个键**（`undefined` = 游客账号）。
       ⚠️ `pass_hash` **不在这里读** —— 它只有一个读口（`loadAuthByEmail`）。 */
    ...(typeof row['email'] === 'string' && row['email'] !== '' ? { email: row['email'] } : {}),
    name: toStr(row['name']),
    root: toStr(row['root'], 'water_metal'),
    body: toStr(row['body'], 'mortal_bone'),
    origin: toStr(row['origin'], 'orphan'),
    realm: toInt(row['realm']),
    cult: toInt(row['cult']),
    cultNeed: toInt(row['cult_need']) || 30,
    hp: toInt(row['hp']),
    hpMax: toInt(row['hp_max']),
    mp: toInt(row['mp']),
    mpMax: toInt(row['mp_max']),
    atk: toInt(row['atk']) || 3,
    stones: toInt(row['stones']),
    items,
    flags,
    /* EXP-SECT-01 / SC-22 + 阶段六动态长图关开关回退：存档地点已不在注册表时优先退回对应动态锚点，再兜底起点。 */
    loc: (() => {
      const rawLoc = toStr(row['loc'], 'jiushi');
      if (Object.hasOwn(LOCATIONS, rawLoc)) return rawLoc;
      const anchor = findAnchorFallbackForLocation(rawLoc);
      return anchor && Object.hasOwn(LOCATIONS, anchor) ? anchor : 'jiushi';
    })(),
    online: toInt(row['online']) === 1,
    visited,
    arts,
    equip,
    quests
  };
  playerStage(player); // Future stages remain structurally representable but are not playable in S1.
  captureFoundation(player, 0);
  ensureCultivationBirth(player);
  migrateRealmExperiences(player);
  ensureMainArt(player);
  if (player.flags.battle?.kind === VISITOR_BATTLE_KIND) {
    const rec = player.flags.battle;
    const cfg = VISITOR_ACTIVITY_CONFIGS.find(c => c.id === rec.meta.activityId);
    const accounts = player.flags.visitorActivities;
    const ledger = accounts && typeof accounts === 'object' && !Array.isArray(accounts) ? (accounts as Record<string, unknown>)[String(rec.meta.activityId)] : undefined;
    if (!cfg || !parseVisitorBattle(rec, player, cfg, ledger)) { player.flags.visitorRecovery = rec; delete player.flags.battle; }
  }
  return player;
}

/**
 * ⚠️ ★ T-159：这份 UPSERT **刻意不含 `email` / `pass_hash`**：
 *   · INSERT 分支：新行两列为 NULL ⇒ 游客账号（注册流程在建号之后单独 `setCredentials` 补写）；
 *   · UPDATE 分支（`ON CONFLICT DO UPDATE SET` 只覆盖列出的列）：**保持原值** ⇒
 *     存档保存永远不会把绑定关系抹掉。
 * 谁要往这里加这两列，先想清楚"已绑定玩家每次存档都被重写邮箱"是不是你要的。
 */
const UPSERT = `
INSERT INTO players (
  id, token, name, root, body, origin, realm, cult, cult_need, cultivation_version, cultivation_json,
  hp, hp_max, mp, mp_max, atk, stones, items, flags, visited,
  arts, equip, quests,
  loc, online,
  created_at, updated_at, last_seen
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  name=excluded.name, root=excluded.root, body=excluded.body, origin=excluded.origin,
  realm=excluded.realm, cult=excluded.cult, cult_need=excluded.cult_need,
  cultivation_version=excluded.cultivation_version, cultivation_json=excluded.cultivation_json,
  hp=excluded.hp, hp_max=excluded.hp_max, mp=excluded.mp, mp_max=excluded.mp_max,
  atk=excluded.atk, stones=excluded.stones, items=excluded.items, flags=excluded.flags,
  visited=excluded.visited, arts=excluded.arts, equip=excluded.equip, quests=excluded.quests,
  loc=excluded.loc, online=excluded.online,
  updated_at=excluded.updated_at, last_seen=excluded.last_seen`;

export function savePlayer(p: Player): void {
  const cultivation = playerStage(p);
  const validated = preflightPlayerCultivation({ realm: p.realm, cult: p.cult, cult_need: p.cultNeed, cultivation_version: 1, cultivation_json: JSON.stringify(cultivation) });
  if (!validated.ok) throw new Error('player_cultivation_' + validated.reason);
  const now = Date.now();
  getDb().prepare(UPSERT).run(
    p.id, p.token, p.name, p.root, p.body, p.origin,
    p.realm, p.cult, p.cultNeed, 1, JSON.stringify(cultivation),
    Math.round(p.hp), p.hpMax, Math.round(p.mp), p.mpMax,
    p.atk, p.stones,
    JSON.stringify(p.items), JSON.stringify(p.flags), JSON.stringify(p.visited ?? {}),
    JSON.stringify(p.arts ?? []), JSON.stringify(p.equip ?? {}), JSON.stringify(p.quests ?? {}),
    p.loc, p.online ? 1 : 0,
    now, now, now
  );
}

export function loadPlayerByToken(token: string): Player | null {
  const row = getDb().prepare('SELECT * FROM players WHERE token = ?').get(token) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToPlayer(row) : null;
}

/** Cross-player settlement must never manufacture another person's heartbeat. */
export function savePlayerPreservingPresence(p: Player): void {
  const prior = getDb().prepare('SELECT online,last_seen FROM players WHERE id=?').get(p.id) as {online:number;last_seen:number}|undefined;
  if (!prior) throw new Error('player_missing');
  savePlayer(p);
  getDb().prepare('UPDATE players SET online=?,last_seen=? WHERE id=?').run(prior.online,prior.last_seen,p.id);
}

/** CH3-SPAR-01 S-B：镜像对手候选——近期活跃的玩家档案（只读快照用；排除自己） */
export function listMirrorCandidates(excludeId: string, limit = 60): Player[] {
  const rows = getDb().prepare('SELECT * FROM players WHERE id != ? ORDER BY last_seen DESC LIMIT ?').all(excludeId, limit) as Array<Record<string, unknown>>;
  const out: Player[] = [];
  for (const row of rows) { try { out.push(rowToPlayer(row)); } catch { /* 别人的坏行不能拖垮这一位的切磋名单：跳过 */ } }
  return out;
}

export function loadPlayerById(id: string): Player | null {
  const row = getDb().prepare('SELECT * FROM players WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToPlayer(row) : null;
}

/**
 * 在线判定：显式 offline 标记 + **心跳新鲜度**双保险。
 *
 * 只靠 `online = 1` 不够 —— 浏览器崩溃/断网时不会有机会发下线，
 * 那样的玩家会永久挂在「附近玩家」里（审计 P0-1 指出的正是这个）。
 * 所以再加一条 last_seen 时间窗：谁在 RUINS_STALE_MS 内碰过服务器，才算在线。
 * 前端每 3 秒轮询一次 /world（会 touchSeen），所以 90 秒是很宽松的阈值。
 */
export const STALE_MS = 90 * 1000;

/** 与附近玩家列表相同的有效在线口径；调用方在恢复事务内读取旧值。 */
export function isPlayerOnline(id: string): boolean {
  return !!getDb().prepare('SELECT 1 FROM players WHERE id=? AND online=1 AND last_seen>?')
    .get(id, Date.now() - STALE_MS);
}

/**
 * ★ **在线人数**（World Idle Freeze 的判据来源）。
 *
 * ⚠️ 它与 `isPlayerOnline()` / `listPlayersAt()` 用**逐字相同**的一条判据
 * （`online = 1 AND last_seen > now - STALE_MS`）—— 这不是"第二套在线口径"，
 * 而是同一条口径的**聚合读数**：把它写在这里、而不是在 `game/` 里再写一遍 SQL，
 * 就是为了让"谁是权威"这件事只有一个答案（AGENTS 铁律：禁止在业务层拼 SQL）。
 */
export function countOnlinePlayers(): number {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS n FROM players WHERE online = 1 AND last_seen > ?')
    .get(Date.now() - STALE_MS) as { n?: number } | undefined;
  return toInt(row?.n);
}

/** 同地点玩家列表（M2 核心：附近玩家）。排除自己，且只列真正在线的。 */
export function listPlayersAt(loc: string, excludeId: string): RealmView[] {
  const cutoff = Date.now() - STALE_MS;
  const rows = getDb()
    .prepare(`SELECT id, name, realm, loc, cultivation_json FROM players
               WHERE loc = ? AND id <> ? AND online = 1 AND last_seen > ?
               ORDER BY updated_at DESC LIMIT 30`)
    .all(loc, excludeId, cutoff) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const realm = toInt(r['realm']);
    let stage; try { stage = parseCultivationStage(JSON.parse(toStr(r['cultivation_json'], 'null'))); } catch { /* Invalid rows are rejected by the full read path. */ }
    return { id: toStr(r['id']), name: toStr(r['name']), realm, realmName: stage ? cultivationName(stage) : REALMS[realm] ?? '凡人' };
  });
}

/** 启动/退出时把所有人置为离线 —— 内存里的会话已经没了，标成在线是错的 */
export function markAllOffline(): number {
  const r = getDb().prepare('UPDATE players SET online = 0 WHERE online = 1').run();
  return Number(r.changes ?? 0);
}

export function setOnline(id: string, online: boolean): void {
  getDb().prepare('UPDATE players SET online = ?, last_seen = ? WHERE id = ?')
    .run(online ? 1 : 0, Date.now(), id);
}

/**
 * 心跳：刷新 last_seen，**并把 online 置回 1**（审计 P1-01 修复）。
 *
 * 为什么必须顺手置 online：`listPlayersAt` 的在线判定是 `online = 1 AND last_seen > cutoff`
 * 双条件，而本函数此前只更新时间、不动 online。于是 ——
 *   · 玩家在页面卸载时发过一次 `presence(online:false)`（或服务重启把全员置 0），
 *   · 之后他在**另一个标签页**继续行动 / 轮询，`online` 却永远停在 0，
 * 结果是"人明明在玩，别人却看不到他"（审计 F1 实测：行动 200，但 online=false）。
 *
 * 这里只负责**数据库字段**；"变回在线要广播一条 join"这件事不在这里 ——
 * 它需要 actor/loc 与事件落库，由 `game/runtime.ts` 的 `markSeen()` 负责。
 */
export function touchSeen(id: string): void {
  getDb().prepare('UPDATE players SET last_seen = ?, online = 1 WHERE id = ?').run(Date.now(), id);
}

/**
 * ★ T-182：这个人**上一次**碰服务器的时刻（ms；没有这个人 ⇒ null）。
 * 「你不在时」要在 `touchSeen` 刷新之前读它 —— 调用方（`runtime.markSeen`）在恢复事务内先读、后刷。
 */
export function lastSeenAt(id: string): number | null {
  const row = getDb().prepare('SELECT last_seen AS v FROM players WHERE id = ?').get(id) as { v?: unknown } | undefined;
  return row && typeof row.v === 'number' && Number.isFinite(row.v) ? row.v : null;
}

export function countPlayers(): number {
  const row = getDb().prepare('SELECT COUNT(*) AS n FROM players').get() as { n?: number } | undefined;
  return toInt(row?.n);
}

/* ================= ★ T-167：角色名 ================= */

/**
 * 同世界是否已有这个名字（**唯一读口**）。
 *
 * `excludeId` 用于「改回自己当前的名字」—— 那不是占用，否则玩家点一下「用这个名字」
 * 会被自己挡住。比较是**精确匹配**（名字不做大小写折叠：`Li` 与 `li` 是两个名字，
 * 与 `domain/player-name.ts` 的规范化口径一致）。
 */
export function isNameTaken(name: string, excludeId?: string): boolean {
  const row = excludeId
    ? getDb().prepare('SELECT 1 FROM players WHERE name = ? AND id <> ?').get(name, excludeId)
    : getDb().prepare('SELECT 1 FROM players WHERE name = ?').get(name);
  return !!row;
}

/* ================= ★ T-159：邮箱账号 ================= */

/**
 * 账号资质的**唯一读口**（登录用）。
 *
 * `passHash` 只在这里出现一次：它**不进 `Player` 对象、不进快照、不进任何日志**。
 * 返回 null 的语义 = 「这个邮箱没有可用账号」（不存在，或存在但没设哈希 ——
 * 后者是不该出现的半状态，读侧按"没有"兜底，绝不给"空哈希可比对"留漏洞）。
 */
export interface AuthRecord {
  player: Player;
  passHash: string;
}

export function loadAuthByEmail(email: string): AuthRecord | null {
  const row = getDb().prepare('SELECT * FROM players WHERE email = ?').get(email) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const passHash = toStr(row['pass_hash']);
  if (!passHash) return null;
  return { player: rowToPlayer(row), passHash };
}

/**
 * 写入账号资质（注册 / 绑定）—— **唯一写口**。
 *
 * 冲突（邮箱已被占用、并发下先查后写仍撞上）⇒ 返回 `false`，**不抛**：
 * 由路由翻译成 409 `email_taken`；`idx_players_email` 唯一索引是最后防线。
 */
export function setCredentials(id: string, email: string, passHash: string): boolean {
  try {
    const r = getDb()
      .prepare('UPDATE players SET email = ?, pass_hash = ?, updated_at = ? WHERE id = ?')
      .run(email, passHash, Date.now(), id);
    return Number(r.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

/**
 * ★ 管理端账号对照页的**唯一读口**（只读）。
 *
 * `live` 与「附近玩家」共用同一条在线判据（`online = 1 AND last_seen > now - STALE_MS`）——
 * 这不是第二套口径，而是同一条口径的聚合读数（与 `countOnlinePlayers` 同一条纪律）。
 * 不分页：内网 ≤10 人量级，`LIMIT` 只作兜底。
 */
export interface AccountRow {
  cultivation?: Player['cultivation'];
  id: string;
  name: string;
  email: string;          /* '' = 未绑定（游客账号） */
  root: string;
  body: string;
  origin: string;
  realm: number;
  loc: string;
  live: boolean;
  createdAt: number;
  lastSeen: number;
  /** ★ T-166：命格（`null` = 没有 / 坏值 —— 存量角色与坏值都读成 null；**只在这里出管理端**） */
  fate: Fate | null;
}

/** `players.flags`（JSON 串）→ 其中的 `fate`（解析失败 / 坏值 ⇒ `null`） */
function fateOfFlagsJson(json: unknown): Fate | null {
  try {
    const o = JSON.parse(toStr(json, '{}')) as Record<string, unknown>;
    return fateOf(o['fate']);
  } catch {
    return null;
  }
}

export function listAccounts(limit = 200): AccountRow[] {
  const rows = getDb()
    .prepare(`SELECT id, name, email, root, body, origin, realm, loc, cultivation_json,
                     (online = 1 AND last_seen > ?) AS live,
                     created_at, last_seen, flags
              FROM players ORDER BY created_at DESC LIMIT ?`)
    .all(Date.now() - STALE_MS, limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: toStr(r['id']),
    name: toStr(r['name']),
    email: toStr(r['email']),
    root: toStr(r['root']),
    body: toStr(r['body']),
    origin: toStr(r['origin']),
    realm: toInt(r['realm']),
    ...(storedAdvancedStage(r['cultivation_json']) ? { cultivation: storedAdvancedStage(r['cultivation_json']) } : {}),
    loc: toStr(r['loc']),
    live: toInt(r['live']) === 1,
    createdAt: toInt(r['created_at']),
    lastSeen: toInt(r['last_seen']),
    fate: fateOfFlagsJson(r['flags'])
  }));
}

/* ================= ★ T-234：删号（级联） ================= */

/**
 * 删号的**唯一写口**：先清这名玩家的私有附属表，再删 `players` 行。返回是否删到了这名玩家。
 *
 * 截至 T-234 仓库里还**没有**删号入口（路由 / 管理页都没有）；这里先把级联收口，
 * 日后接删号的路由只调本函数，不在别处各删各的。当前级联：
 *   · `npc_player_memory`（T-234 / D-253：NPC × 玩家 对话摘要）
 *   · `realm_ai_text`（C2-11d / D-310：破境资料 / 经历的 AI 展示缓存）
 * 日后新增「按玩家私有」的表，在这里追加一行。
 *
 * 不自开事务（调用方可能已在 `transaction()` 里）；需要原子性时由调用方包 `transaction()`。
 */
export function deletePlayer(id: string): boolean {
  // Reject before ANY auxiliary cleanup; instance identity and saves are retained.
  if(new PrivateWorldInstanceRepository().listOwned(id).length)throw Error('player_has_private_world');
  // D-LW6-02: reject before auxiliary cleanup; immutable creations are retained.
  if (listPrivateCreationHeads(id).length > 0) throw new Error('player_has_creations');
  deletePairMemoryForPlayer(id);
  deleteRealmAiTextForPlayer(id);
  return Number(getDb().prepare('DELETE FROM players WHERE id = ?').run(id).changes) > 0;
}

/** C2-52d: restore shared escort ownership from the existing authoritative player flags. */
export function loadEscortTravelers(): Player[] {
  return getDb().prepare("SELECT * FROM players WHERE json_valid(flags) AND json_type(flags, '$.journey.escort') = 'object'").all()
    .map(row => rowToPlayer(row as Record<string, unknown>)).filter(p => !!p.flags.journey?.escort);
}

/** PGX host restoration reads only raw location/private flags before any normal player hydration. */
export function hasPgxRecoveryPlayers():boolean {
  // Orphaned historical rows do not require a live world host. Real owners retain OFF recovery.
  if(getDb().prepare('SELECT 1 FROM pgx_fortune_owners f JOIN players p ON p.id=f.owner_id LIMIT 1').get())return true;
  return getDb().prepare('SELECT loc,flags FROM players').all().some(row=>{
    if(typeof row.loc==='string'&&row.loc.startsWith('pgx_'))return true;
    try{const flags=JSON.parse(String(row.flags));return !!flags&&typeof flags==='object'&&(Object.hasOwn(flags,'pgxWorkflows')||Object.hasOwn(flags,'pgxForge'));}catch{return false;}
  });
}
