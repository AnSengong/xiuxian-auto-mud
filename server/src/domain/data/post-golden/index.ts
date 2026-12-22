/** Explicit registration boundary. The author packets themselves have no global side effects. */
import {QINGXUAN_HEAD} from '../sects/qingxuan.ts';
import {TAIXUAN_HEAD} from '../sects/taixuan.ts';
import {DANXIA_HEAD} from '../sects/danxia-head.ts';
import type {PgxHeadPacket} from '../../sect-referral.ts';
export const PGX_HEAD_PACKETS:readonly PgxHeadPacket[]=[QINGXUAN_HEAD,TAIXUAN_HEAD,DANXIA_HEAD];
