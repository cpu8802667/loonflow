def mark_controlled_fields(components):
    """Keep dependency markers when node permissions omit the controlling component."""
    fields = [child for component in components for child in
              (component.get('children', []) if component.get('type') == 'row' else [component])]
    controlled = set()
    for field in fields:
        if field.get('type') not in ('radio', 'checkbox', 'select'):
            continue
        props = field.get('props') or {}
        options = {o.get('key') for o in props.get('options_with_keys', [])}
        for rule in props.get('option_visibility', []):
            if rule.get('option_key') in options:
                controlled.update(rule.get('show_field_keys', []))
    for field in fields:
        field.setdefault('props', {})['linkage_controlled'] = field['component_key'] in controlled
    return components


def validate_field_visibility(components):
    from service.exception.custom_common_exception import CustomCommonException
    fields = [child for component in components for child in
              (component.get('children', []) if component.get('type') == 'row' else [component])]
    graph = {}
    for field in fields:
        props = field.get('props') or {}
        rules = props.get('option_visibility', [])
        if not isinstance(rules, list) or len(rules) > 100:
            raise CustomCommonException('选项显示联动配置无效')
        for rule in rules:
            if (field.get('type') not in ('radio', 'checkbox', 'select') or not isinstance(rule, dict)
                    or not isinstance(rule.get('option_key'), str)
                    or not isinstance(rule.get('show_field_keys'), list)
                    or len(rule['show_field_keys']) > 200
                    or any(not isinstance(key, str) for key in rule['show_field_keys'])):
                raise CustomCommonException('选项显示联动配置无效')
            graph.setdefault(field['component_key'], set()).update(rule['show_field_keys'])
    visiting, visited = set(), set()
    def visit(key):
        if key in visiting:
            raise CustomCommonException('字段显示联动不能形成循环，请调整关联字段')
        if key in visited:
            return
        visiting.add(key)
        for target in graph.get(key, ()):
            visit(target)
        visiting.remove(key)
        visited.add(key)
    for key in graph:
        visit(key)


def hidden_linked_fields(components, values, permissions=None):
    """Resolve option visibility without allowing hidden controllers or cycles to activate fields."""
    permissions = permissions or {}
    fields = {c['component_key']: c for c in components}
    rules = []
    for key, field in fields.items():
        if field.get('type') not in ('radio', 'checkbox', 'select'):
            continue
        props = field.get('props') or {}
        options = {o.get('key') for o in props.get('options_with_keys', [])}
        for rule in props.get('option_visibility', []):
            if rule.get('option_key') in options:
                rules.append((key, rule['option_key'], set(rule.get('show_field_keys', [])) & fields.keys()))
    controlled = set().union(*(targets for _, _, targets in rules)) if rules else set()
    allowed = {key for key in fields if permissions.get(key) != 'hidden'}
    visible = allowed - controlled
    for _ in fields:
        before = len(visible)
        for key, option, targets in rules:
            value = values.get(key, (fields[key].get('props') or {}).get('default_value'))
            selected = value if isinstance(value, list) else value.split(',') if isinstance(value, str) and (fields[key]['type'] == 'checkbox' or (fields[key]['type'] == 'select' and (fields[key].get('props') or {}).get('multiple'))) else [value]
            selected = [item.get('key') if isinstance(item, dict) else item.strip() if isinstance(item, str) else item for item in selected]
            if key in visible and option in selected:
                visible.update(targets & allowed)
        if len(visible) == before:
            break
    return controlled - visible
