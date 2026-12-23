/**
 * 私人创作（自建场景文本）接口，由 routes/game.ts 注册。
 * 默认门控：仅当 LIVING_WORLD_CREATIONS_ENABLED=1 时开放生效；校验在 domain/private-creations.ts。
 */
import type {FastifyInstance} from 'fastify';
import {currentPlayer} from './auth.ts';
import {LIVING_WORLD_CREATIONS_ENABLED} from '../shared/config.ts';
import {authorizedCreationLocations} from '../game/private-creations.ts';
import {LOCATIONS} from '../domain/world-data.ts';
import {validateSceneText} from '../domain/private-creations.ts';
import {listHeads,loadHead,loadVersion,listVersions} from '../db/repositories/private-creation-repo.ts';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerPrivateCreations(app:FastifyInstance):void {
  app.get<{Params:{id?:string};Querystring:{revision?:string}}>('/creations',async(req,reply)=>{
    const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});
    if(!LIVING_WORLD_CREATIONS_ENABLED)return reply.code(404).send({ok:false,error:'creations_disabled'});
    const locations=authorizedCreationLocations(p).map(id=>({id,name:LOCATIONS[id]!.name}));
    const creations=listHeads(p.id).map(head=>{const v=loadVersion(p.id,head.id);return {...head,title:v?.content.title,locationId:v?.content.locationId};});
    return {ok:true,creations,locations};
  });
  app.get<{Params:{id:string}}>('/creations/:id/versions',async(req,reply)=>{
    const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});
    if(!LIVING_WORLD_CREATIONS_ENABLED)return reply.code(404).send({ok:false,error:'creations_disabled'});
    if(!UUID.test(req.params.id))return reply.code(400).send({ok:false,error:'bad_creation_id'});
    const id=req.params.id.toLowerCase();if(!loadHead(p.id,id))return reply.code(404).send({ok:false,error:'not_found'});
    return {ok:true,versions:listVersions(p.id,id)};
  });
  app.get<{Params:{id:string};Querystring:{revision?:string}}>('/creations/:id',async(req,reply)=>{
    const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});
    if(!LIVING_WORLD_CREATIONS_ENABLED)return reply.code(404).send({ok:false,error:'creations_disabled'});
    const raw=req.query.revision;
    if(!UUID.test(req.params.id)||(raw!==undefined&&(!/^[1-9]\d*$/.test(raw)||!Number.isSafeInteger(Number(raw)))))return reply.code(400).send({ok:false,error:'bad_creation_id'});
    const creation=loadVersion(p.id,req.params.id.toLowerCase(),raw===undefined?undefined:Number(raw));
    if(!creation)return reply.code(404).send({ok:false,error:'not_found'});
    return {ok:true,creation:{...creation,validation:validateSceneText(creation.content,authorizedCreationLocations(p))}};
  });
}
