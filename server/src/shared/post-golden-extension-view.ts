/** 后金扩展的模板视图类型：从请求类型派生并去掉 requestId，供前端直接渲染可用动作。 */
import type {PgxExtensionRequest} from './post-golden-extension-request.ts';
type WithoutRequest<T> = T extends unknown?Omit<T,'requestId'>:never;
type FortuneRequest=import('./post-golden-fortune-request.ts').FortuneRequest;
export type ExtensionTemplate=(WithoutRequest<Exclude<PgxExtensionRequest,FortuneRequest>>&{operation?:never;resourceId?:string;choiceId?:string})|Omit<FortuneRequest,'requestId'>&{resourceId?:never};
type WithoutActionRequest<T>=T extends {pgx:infer Q}?Omit<T,'pgx'>&{pgx:Omit<Q,'requestId'>&{resourceId?:never}}:never;
export type FortuneActionTemplate=WithoutActionRequest<import('./post-golden-fortune-request.ts').FortuneAction>;
