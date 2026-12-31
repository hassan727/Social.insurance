
select * from public.crm_publish_workflow_version(
  'general_case','case','متابعة حالة عامة',
  '{
    "initialStatus":"open",
    "statuses":[
      {"key":"open","label":"مفتوح"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار إجراء"},
      {"key":"resolved","label":"تم الحل","terminal":true},
      {"key":"dismissed","label":"مستبعد","terminal":true}
    ],
    "terminalStatuses":["resolved","dismissed"],
    "transitions":{
      "open":["in_progress","waiting","dismissed"],
      "in_progress":["waiting","resolved","dismissed"],
      "waiting":["in_progress","resolved","dismissed"]
    },
    "reasonRequiredFor":["resolved","dismissed"]
  }'::jsonb,'system bootstrap'
);
select * from public.crm_publish_workflow_version(
  'general_task','task','متابعة مهمة عامة',
  '{
    "initialStatus":"todo",
    "statuses":[
      {"key":"todo","label":"مطلوب"},
      {"key":"in_progress","label":"قيد التنفيذ"},
      {"key":"waiting","label":"بانتظار"},
      {"key":"completed","label":"مكتمل","terminal":true},
      {"key":"cancelled","label":"ملغي","terminal":true}
    ],
    "terminalStatuses":["completed","cancelled"],
    "transitions":{
      "todo":["in_progress","waiting","cancelled"],
      "in_progress":["waiting","completed","cancelled"],
      "waiting":["in_progress","completed","cancelled"]
    },
    "reasonRequiredFor":["completed","cancelled"]
  }'::jsonb,'system bootstrap'
);
