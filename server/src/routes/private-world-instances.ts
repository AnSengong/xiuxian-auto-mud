import type {FastifyInstance,FastifyRequest,FastifyReply} from 'fastify';
import type {Player} from '../domain/types.ts';
import {parsePrivateWorldControl,type PrivateWorldControlKind} from '../domain/private-world-instances.ts';
import {currentPlayer} from './auth.ts';
import {runPrivateWorldAction,ownedPrivateWorlds,privateWorldRequest} from '../game/runtime.ts';
const kinds=['create','start','enter','stop'];
export async function handlePrivateWorldAction(req:FastifyRequest,reply:FastifyReply,p:Player,body:{type?:string;privateWorld?:unknown}){
  const kind=body.type?.slice('private_world_'.length) as PrivateWorldControlKind;
  if(!kinds.includes(kind)||Object.keys(body).some(k=>!['type','privateWorld'].includes(k)))return reply.code(400).send({ok:false,error:'bad_request'});
  const parsed=parsePrivateWorldControl(kind,body.privateWorld);if(!parsed.ok)return reply.code(400).send({ok:false,error:parsed.error});
  const outcome=await runPrivateWorldAction(p,{type:body.type as never,privateWorld:parsed.input});
  if(currentPlayer(req)?.id!==p.id)return reply.code(401).send({ok:false,error:'no_session'});
  return reply.code(outcome.ok?200:400).send(outcome);
}
export function registerPrivateWorldInstances(app:FastifyInstance){
  app.get('/private-worlds',async(req,reply)=>{const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});return ownedPrivateWorlds(p.id);});
  app.route<{Params:{id:string;generation:string;'*':string}}>({method:['GET','POST'],url:'/private-worlds/play/:id/:generation/*',handler:async(req,reply)=>{
    const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});
    const {id,generation}=req.params,route='/'+req.params['*'];
    const raw=req.raw.url??'';
    if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)||! /^[1-9]\d*$/.test(generation)||!Number.isSafeInteger(Number(generation))||raw.includes('%')||raw.includes('\\'))return reply.code(400).send({ok:false,error:'bad_request'});
    const reads=['/world','/me','/events','/chat','/chat/recent','/map','/rumors'],writes=['/action','/chat'];
    if(!(req.method==='GET'&&reads.includes(route))&&!(req.method==='POST'&&writes.includes(route)))return reply.code(403).send({ok:false,error:'disabled'});
    if(req.method==='POST'&&route==='/action'&&typeof (req.body as any)?.type==='string'&&(req.body as any).type.startsWith('private_world_'))return reply.code(403).send({ok:false,error:'disabled'});
    const query=raw.includes('?')?raw.slice(raw.indexOf('?')):'';
    if([...new URLSearchParams(query).keys()].some(k=>!['since','scope','limit','before','psince'].includes(k)))return reply.code(400).send({ok:false,error:'bad_request'});
    try{
      const response=await privateWorldRequest(p.id,id,Number(generation),{method:req.method as 'GET'|'POST',path:route+query,...(req.method==='POST'?{body:req.body}:{})});
      if(currentPlayer(req)?.id!==p.id)return reply.code(401).send({ok:false,error:'no_session'});
      reply.header('Cache-Control','no-store');return reply.code(response.statusCode).send(response.body);
    }catch(error){const code=error instanceof Error?error.message:'';const known=['disabled','not_found','bad_request','stale_generation','instance_not_ready','host_failed','path_invalid'];return reply.code(code==='not_found'?404:409).send({ok:false,error:known.includes(code)?code:'host_failed'});}
  }});
}
