/**
 * ★ **T-095：话题台词表** —— 知情的 NPC 心里挂着一件事时，**再被搭话**会怎么说。
 *
 * 取句规则在 `domain/topic-talk.ts`：取这名 NPC **最新**的一条带话题的知识，
 * 按他对这名玩家的关系档选"生人 / 熟人"两种说法之一；同一件事对同一名玩家只说一次。
 *
 * ⚠️ 三条纪律：
 *   · **只写知情者**：没有台词的 NPC 即便知道也照常说话（不强行让每个人都提这件事）；
 *   · **不含数值、不含判据**：台词只描述"他知道什么、他怎么看"，不承诺奖励；
 *   · 引号口径与 `NpcDef.lines` 一致（`"…"`），由 `talk.ts` 统一拼 `⟨名字⟩ `。
 *
 * `beast_threat_cleared`（了结之后的说法）与道谢归 T-096。
 */
import type { KnowledgeTopic } from '../types.ts';

export interface TopicLine {
  /** 关系档在「亲近」以下（含陌生人、面熟、提防） */
  stranger: string;
  /** 关系档「亲近」「敬你」 */
  familiar: string;
}

export const TOPIC_LINES: Record<string, Partial<Record<KnowledgeTopic, TopicLine>>> = {
  /* 发现者：他亲眼见过那爪印 */
  zhoudatyan: {
    beast_threat: {
      stranger: '"林子里进了个东西，吃羊不吐骨头。你要进山，别往深处走。"',
      familiar: '"那东西的爪印我比过，比狼大一圈。你手上要是真有功夫——这事我正想找个人商量。"'
    },
    /* ★ T-096：了结之后 */
    beast_threat_cleared: {
      stranger: '"林子里那东西让人收拾了。羊总算保住了。"',
      familiar: '"那东西没了，林子里又能下套子了。改天请你喝酒。"'
    }
  },
  /* 樵夫：常在后山砍柴，最容易从猎户那儿听说 */
  qiaofu: {
    beast_threat: {
      stranger: '"这几天别往后山去砍柴，林子里有东西。"',
      familiar: '"后山那东西，周大眼说眼睛是青的。你要去，结个伴。"'
    },
    beast_threat_cleared: {
      stranger: '"听说后山那东西没了？那我明儿就去砍柴。"',
      familiar: '"后山清净了，托你们的福。"'
    }
  },
  /* 王掌柜：酒肆里什么话都听得到 */
  wangzhanggui: {
    beast_threat: {
      stranger: '"客官要往后山去？听说连猎户都不敢进了。"',
      familiar: '"周大眼前两天来喝闷酒，说林子里那东西他一个人对付不了。"'
    },
    beast_threat_cleared: {
      stranger: '"客官听说没？后山那东西被人收拾了。"',
      familiar: '"后山那东西没了。周大眼今早还来沽了两斤酒，说要谢人。"'
    }
  }
};

/**
 * ★ **T-096：道谢台词** —— 他记得"你替他办成了托付的事"（核心记忆 `HELP_MEMORY_WHAT`）时，**对你说一次**。
 *
 * 只写真的会托付事情的人（今天是周大眼：异兽委托的发布者）。道谢优先于话题句：
 * 帮过他的人再来，他先说的是这件事，然后才是"林子消停了"。
 */
export const THANKS_LINES: Record<string, string> = {
  zhoudatyan: '"林子里那东西，是你收拾的吧？爪印我去看过了。这份情，我周大眼记下了。"'
};
