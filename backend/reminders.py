import sqlite3, time, threading, smtplib, ssl
from email.message import EmailMessage
import os, logging
from pathlib import Path
from contextlib import closing
from fastapi import APIRouter, Request, HTTPException
from .security import require_local
router = APIRouter()
DB = Path(__file__).resolve().parent.parent / 'reminders.sqlite3'
def db():
    c=sqlite3.connect(DB,timeout=10)
    c.execute('CREATE TABLE IF NOT EXISTS pending (id TEXT PRIMARY KEY, title TEXT, body TEXT, due REAL)')
    c.execute('CREATE TABLE IF NOT EXISTS sent (id TEXT PRIMARY KEY)')
    return c
@router.post('/api/reminders/sync')
def sync_reminders(data:dict, request:Request):
    require_local(request)
    with closing(db()) as c, c:
        c.execute('DELETE FROM pending')
        if data.get('enabled'):
            for x in data.get('items',[])[:500]:
                c.execute('INSERT OR IGNORE INTO pending VALUES (?,?,?,?)',(str(x['id'])[:300],str(x['title'])[:300],str(x['body'])[:1000],float(x['due'])/1000))
    return {'configured':bool(os.getenv('NOWRA_SMTP_HOST') and os.getenv('NOWRA_EMAIL_TO') and (os.getenv('NOWRA_EMAIL_FROM') or os.getenv('NOWRA_SMTP_USER')) and (not os.getenv('NOWRA_SMTP_USER') or os.getenv('NOWRA_SMTP_PASSWORD')))}
def reminder_worker():
    while True:
        try:
            host=os.getenv('NOWRA_SMTP_HOST'); recipient=os.getenv('NOWRA_EMAIL_TO'); sender=os.getenv('NOWRA_EMAIL_FROM') or os.getenv('NOWRA_SMTP_USER')
            if host and recipient and sender:
                with closing(db()) as c, c:
                    rows=c.execute('SELECT id,title,body FROM pending WHERE due<=? AND due>? AND id NOT IN (SELECT id FROM sent)',(time.time(),time.time()-86400)).fetchall()
                    for ident,title,body in rows:
                        m=EmailMessage();m['From']=sender;m['To']=recipient;m['Subject']='NOWRA: '+title.replace('\n',' ').replace('\r',' ');m.set_content(body+'\n\nYour time is now.')
                        with smtplib.SMTP(host,int(os.getenv('NOWRA_SMTP_PORT','587')),timeout=20) as smtp:
                            smtp.starttls(context=ssl.create_default_context())
                            if os.getenv('NOWRA_SMTP_USER'): smtp.login(os.environ['NOWRA_SMTP_USER'],os.environ['NOWRA_SMTP_PASSWORD'])
                            smtp.send_message(m)
                        c.execute('INSERT OR IGNORE INTO sent VALUES (?)',(ident,));c.commit()
        except Exception as e: print('Reminder delivery:',type(e).__name__,flush=True)
        time.sleep(30)
@router.on_event('startup')
def start_reminders(): threading.Thread(target=reminder_worker,daemon=True).start()
