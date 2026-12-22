const english = new Map([
  ['Безвозвратное удаление файлов', 'Permanent file deletion'],
  ['Потеря изменений или истории Git', 'Loss of Git changes or history'],
  ['Перезапись диска или файловой системы', 'Disk or filesystem overwrite'],
  ['Изменение ключей доступа или системной конфигурации', 'Credential or system configuration change'],
  ['Удаление данных из базы', 'Database deletion'],
  ['Выключение или перезагрузка системы', 'System shutdown or reboot'],
  ['Остановка сервиса или удаление инфраструктуры', 'Service interruption or infrastructure removal'],
  ['Разрушительная операция MCP', 'Destructive MCP operation'],
  ['Запрет оператора', 'Blocked by operator policy'],
  ['Запрет в текущем поручении', 'Forbidden by the current request'],
  ['Подтверждение по правилу оператора', 'Operator policy requires confirmation'],
  ['Подтверждение по поручению', 'User requested confirmation'],
]);

export function language(env: NodeJS.ProcessEnv) {
  const locale = env.OMP_AUTO_LANG || env.LC_ALL || env.LC_MESSAGES || env.LANG || 'en';
  const ru = /^ru(?:$|[-_.@])/i.test(locale);
  return {
    text: (en: string, russian: string) => ru ? russian : en,
    reason: (value: string) => ru ? value : english.get(value) ?? 'Critical operation',
  };
}
