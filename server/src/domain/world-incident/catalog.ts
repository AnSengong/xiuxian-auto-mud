/** Explicit, versioned, immutable server catalog. Construction performs no registration or IO. */
import type {IncidentTemplate} from '../data/world-incidents.ts';
import {templateViolations} from './rules.ts';
import {bindIncidentTemplateCatalog,incidentCatalogTemplateOf,type IncidentTemplateCatalog} from './contracts.ts';
export type {IncidentTemplateCatalog} from './contracts.ts';
function freeze<T>(value:T):T {if(value&&typeof value==='object'){for(const x of Object.values(value))freeze(x);Object.freeze(value);}return value;}
export function createIncidentTemplateCatalog(policyId:string,templates:readonly IncidentTemplate[]):IncidentTemplateCatalog {
  if(!/^[a-z][a-z0-9_-]{0,79}$/.test(policyId)||!templates.length||templates.length>16||new Set(templates.map(t=>t.id)).size!==templates.length||templates.some(t=>templateViolations(t).length))throw Error('invalid_incident_catalog');
  return bindIncidentTemplateCatalog(policyId,templates.map(t=>freeze(structuredClone(t))));
}
export function catalogTemplateOf(catalog:IncidentTemplateCatalog,id:string):IncidentTemplate|undefined {return incidentCatalogTemplateOf(catalog,id) as IncidentTemplate|undefined;}
