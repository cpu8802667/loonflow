import csv
from zoneinfo import ZoneInfo
from django.http import StreamingHttpResponse
from apps.ticket.export_view import cell

QUALITY = {'recorded':'实测','estimated':'估算','incomplete':'不完整','observed':'起点未采集'}
REASONS = {'ongoing':'统计中','finished':'正常办结','agree':'同意','accept':'同意','reject':'驳回',
           'force_closed':'强制关闭','closed':'手动关闭','deleted':'删除','withdraw':'撤回','submit':'提交','transition':'流转'}


class Echo:
    def write(self, value):
        return value


def daily_csv(queryset):
    def rows():
        writer = csv.writer(Echo())
        yield '\ufeff' + writer.writerow(['日期','工作流','节点','分类','服务方案','进入','离开','重复进入','未离开',
            '当日原始耗时（小时）','当日挂起时长（小时）','当日有效停留（小时）','当日服务耗时（小时）',
            '有效填写估算（小时）','平均处理服务耗时（小时）','记录质量','离开原因','更新于（北京时间）',
            '工作流 ID','版本 ID','节点 ID','分类编码','离开节点完整服务耗时（秒）'])
        for r in queryset.iterator(chunk_size=500):
            d = r.dimensions
            def hours(seconds):
                return round(seconds / 3600, 6)
            yield writer.writerow([cell(v) for v in [
                r.day, d.get('workflow_name'), d.get('node_name'), d.get('category_name'),
                f"{d.get('policy_code')} v{d.get('policy_revision')}", r.entered, r.departed, r.repeated, r.backlog,
                hours(r.raw_seconds), hours(r.held_seconds), hours(r.effective_seconds), hours(r.service_seconds),
                hours(r.active_fill_seconds) if d.get('node_type')=='start' else '',
                hours(r.completed_service_seconds/r.departed) if r.departed else '',
                QUALITY.get(d.get('quality'),d.get('quality')), REASONS.get(d.get('exit_reason'),d.get('exit_reason')),
                r.calculated_at.astimezone(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M:%S'),
                d.get('workflow_id'), d.get('version_id'), d.get('node_id'), d.get('category'), r.completed_service_seconds]])
    response = StreamingHttpResponse(rows(), content_type='text/csv; charset=utf-8')
    response['Content-Disposition'] = 'attachment; filename="timing-report.csv"'
    response['Cache-Control'] = 'no-store'
    return response
