export async function probeGmail(env,getToken,request){
  if(!env.GMAIL_CLIENT_ID||!env.GMAIL_CLIENT_SECRET)return "not_configured";
  try{
    const token=await getToken(env);
    if(!token)return "missing_token";
    const body=Object.entries({client_id:env.GMAIL_CLIENT_ID,client_secret:env.GMAIL_CLIENT_SECRET,refresh_token:token,grant_type:"refresh_token"}).map(([k,v])=>encodeURIComponent(k)+"="+encodeURIComponent(v)).join("&");
    const r=await request("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
    if(r.ok){const data=await r.json();return typeof data.access_token==="string"&&data.access_token?"ok":"invalid_response";}
    if(r.status===400||r.status===401){const data=await r.json().catch(()=>({}));if(data.error==="invalid_grant")return "reauth_required";if(["invalid_client","unauthorized_client"].includes(data.error))return "client_invalid";}
    return "check_failed";
  }catch{return "check_failed";}
}

export async function probeLine(env,request){
  if(!env.LINE_CHANNEL_ACCESS_TOKEN)return "not_configured";
  try{const r=await request("https://api.line.me/v2/bot/info",{headers:{Authorization:`Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`}});return r.ok?"ok":[401,403].includes(r.status)?"token_invalid":"check_failed";}catch{return "check_failed";}
}

export async function runAuthHealth({now,load,save,checkGmail,checkLine,notify,log}){
  const old=await load()||{};
  const interval=old.gmail==="ok"&&old.line==="ok"?86400000:3600000;
  if(Number.isFinite(old.checkedAt)&&now>=old.checkedAt&&now-old.checkedAt<interval)return "skipped";
  const [gmail,line]=await Promise.all([checkGmail(),checkLine()]);
  const next={checkedAt:now,gmail,line,notified:{}};
  for(const channel of ["gmail","line"]){
    const status=next[channel];
    if(status!=="ok"&&old.notified?.[channel]===status)next.notified[channel]=status;
    log(channel,status);
  }
  await save(next);
  for(const channel of ["gmail","line"]){
    const other=channel==="gmail"?"line":"gmail";
    if(next[channel]==="ok"||next[other]!=="ok"||next.notified[channel])continue;
    if(next[channel]==="check_failed"&&old[channel]!=="check_failed")continue;
    try{if(await notify(other,channel,next[channel])){next.notified[channel]=next[channel];await save(next);}}catch{log(channel,"alert_failed");}
  }
  return next;
}
