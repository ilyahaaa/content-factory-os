'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { parseBlueprint } from '../../lib/stage/blueprint';
import { cbrUrl, isoDay, parseCbrUsd, rateText, verifiedRateSource } from '../../lib/stage/currency';
import type { Scope } from '../../lib/stage/database';
import { stagePath } from '../../lib/stage/paths';
import { stageSession } from '../../lib/stage/session';
import { isUuid } from '../../lib/stage/validation';
import type { FormState } from './forms';

async function ownerSession(scope: Scope) {
  if (!isUuid(scope?.tenant)||!isUuid(scope?.project)) return null;
  const session=await stageSession(true);
  if (session.status!=='ready') return null;
  const {data}=await session.client.from('memberships').select('role').eq('tenant_id',scope.tenant)
    .eq('user_id',session.userId).maybeSingle();
  return data?.role==='owner'?session:null;
}

function operationError(code: string|undefined, message: string) {
  return code==='42501'?'Для этого действия требуется владелец проекта.'
    :code==='40001'?'Версия изменилась. Откройте страницу заново.':message;
}

export async function importBlueprint(scope: Scope,version:number,_state:FormState,form:FormData):Promise<FormState> {
  const session=await ownerSession(scope);
  if (!session||!Number.isSafeInteger(version)||version<0) return {error:'Импорт доступен владельцу проекта.'};
  const file=form.get('blueprint_file');
  if (file instanceof File && file.size>55000) return {error:'Размер Blueprint ограничен 55 КБ.'};
  const input=file instanceof File && file.size ? await file.text() : String(form.get('blueprint')??'');
  try {
    const content=parseBlueprint(input);
    const {error}=await session.client.rpc('cfos_strategy_center_write',{
      p_tenant:scope.tenant,p_project:scope.project,p_kind:'strategy',p_version:version,p_action:'save',p_content:content,
    });
    if (error) return {error:operationError(error.code,'Завершите рассмотрение текущего черновика и проверьте размер Blueprint.')};
  } catch(error) {
    return {error:error instanceof SyntaxError?'Укажите корректный JSON.'
      :error instanceof Error?error.message:'Проверьте файл Blueprint.'};
  }
  revalidatePath('/stage');
  redirect(stagePath(scope.tenant,scope.project,undefined,'strategy')+'&step=7');
}

export async function saveCurrency(scope:Scope,version:number,_state:FormState,form:FormData):Promise<FormState> {
  const session=await ownerSession(scope);
  if (!session||!Number.isSafeInteger(version)||version<0) return {error:'Настройки валют доступны владельцу проекта.'};
  const keys=['base_currency','reporting_currency','public_currency','source','rate_date','rate','source_url','public_step'] as const;
  const values=Object.fromEntries(keys.map(key=>[key,String(form.get(key)??'').slice(0,360)]));
  const {base_currency,reporting_currency,public_currency,source,rate_date,rate,source_url,public_step}=values;
  if (!['RUB','USD'].includes(base_currency) || !['RUB','USD','RUB/USD'].includes(reporting_currency) ||
    !['RUB','USD'].includes(public_currency) || !['cbr','manual'].includes(source) || !isoDay(rate_date) ||
    rate_date<'1998-01-01' || rate_date>new Date().toISOString().slice(0,10) ||
    !/^[0-9]{3,9}$/.test(public_step) || Number(public_step)>100000000 || Number(public_step)<100) {
    return {error:'Проверьте валюты, дату и шаг округления.',values};
  }
  try {
    let evidence;
    if (source==='cbr') {
      try {
        const response=await fetch(cbrUrl(rate_date),{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000)});
        if (!response.ok) throw new Error();
        const body=await response.arrayBuffer();
        if (body.byteLength>180000) throw new Error();
        evidence=parseCbrUsd(new TextDecoder('windows-1251').decode(body),rate_date);
      } catch {
        return {error:'ЦБ РФ не подтвердил курс. Повторите запрос или выберите ручной ввод со ссылкой и датой.',values};
      }
    } else {
      if (form.get('verified')!=='on') return {error:'Сверьте курс и дату с источником и отметьте подтверждение.',values};
      evidence={rate_date,rub_per_usd:rateText(rate),source_url:verifiedRateSource(source_url)};
    }
    const {error}=await session.client.rpc('cfos_currency_save',{
      p_tenant:scope.tenant,p_project:scope.project,p_version:version,p_base:base_currency,p_reporting:reporting_currency,
      p_public:public_currency,p_source:source,p_date:evidence.rate_date,p_rate:evidence.rub_per_usd,p_url:evidence.source_url,
      p_step:Number(public_step),
    });
    if (error) return {error:operationError(error.code,'Сохранить курс не удалось. Проверьте дату и значения.'),values};
  } catch(error) {
    return {error:error instanceof Error?error.message:'Курс недоступен.',values};
  }
  revalidatePath('/stage');
  redirect(stagePath(scope.tenant,scope.project,undefined,'strategy')+'&step=9#pilot-settings');
}

export async function saveOwnerTime(scope:Scope,_state:FormState,form:FormData):Promise<FormState> {
  const session=await ownerSession(scope);
  if (!session) return {error:'Табель доступен владельцу проекта.'};
  const day=String(form.get('day')??''), minutes=String(form.get('minutes')??''), operations=String(form.get('operations')??'');
  const values={day,minutes,operations};
  if (!isoDay(day) || !/^\d{1,4}$/.test(minutes) || Number(minutes)>1440 ||
    !/^\d{1,3}$/.test(operations) || Number(operations)>300) return {error:'Проверьте дату и фактические значения дня.',values};
  const {error}=await session.client.rpc('cfos_owner_time_save',{
    p_tenant:scope.tenant,p_project:scope.project,p_day:day,p_minutes:Number(minutes),p_operations:Number(operations),
  });
  if (error) return {error:operationError(error.code,'Укажите прошедший или текущий день по часовому поясу проекта.'),values};
  revalidatePath('/stage');
  redirect(stagePath(scope.tenant,scope.project,undefined,'strategy')+'&step=9#owner-time');
}
