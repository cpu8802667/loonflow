const columnTypes = new Set([
    'text', 'textarea', 'number', 'select', 'radio', 'checkbox',
    'user', 'department', 'date', 'time', 'datetime', 'externaldata'
]);

export const supportsInlineTableColumn = (type: string) => columnTypes.has(type);
