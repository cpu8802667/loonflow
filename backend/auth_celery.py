from tasks import app

app.conf.beat_schedule = {
    "directory": {"task": "directory.schedule", "schedule": 60.0, "options": {"queue": "loonflow_auth_sync"}}
}
