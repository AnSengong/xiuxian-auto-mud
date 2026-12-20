import type {FastifyInstance} from 'fastify';
import {currentPlayer} from './auth.ts';
import {LOCATIONS} from '../domain/world-data.ts';
import {LIVING_WORLD_PUBLIC_CREATIONS_ENABLED} from '../shared/config.ts';
import {listActiveAt} from '../db/repositories/public-creation-repo.ts';
import {ownedPublicationView} from '../game/public-creations.ts';
export function registerPublicCreations(app:FastifyInstance):void {
  app.get('/creations/public',async(req,reply)=>{const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});if(Object.keys(req.query as object).length)return reply.code(400).send({ok:false,error:'bad_publication'});return {ok:true,enabled:LIVING_WORLD_PUBLIC_CREATIONS_ENABLED,locationId:p.loc,locationName:LOCATIONS[p.loc]?.name??p.loc,items:LIVING_WORLD_PUBLIC_CREATIONS_ENABLED?listActiveAt(p.loc):[]};});
  app.get('/creations/publications',async(req,reply)=>{const p=currentPlayer(req);if(!p)return reply.code(401).send({ok:false,error:'no_session'});if(Object.keys(req.query as object).length)return reply.code(400).send({ok:false,error:'bad_publication'});return {ok:true,...ownedPublicationView(p)};});
}
