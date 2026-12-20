import json
from threading import Thread
from uuid import uuid4

from django.db import close_old_connections, connections, transaction
from django.utils import timezone

from .models import ModelDownload
from .model_service import ollama_request


def run_download(download_id, run_id):
    close_old_connections()
    current = ModelDownload.objects.filter(pk=download_id, run_id=run_id, status='running')
    try:
        name = current.values_list('name', flat=True).first()
        if not name:
            return
        layers = {}
        with ollama_request('/api/pull', {'model': name, 'stream': True}, timeout=3600) as response:
            for line in response:
                if not line.strip():
                    continue
                event = json.loads(line)
                if event.get('error'):
                    raise ValueError(event['error'])
                if event.get('digest') and event.get('total'):
                    previous = layers.get(event['digest'], {})
                    total = max(0, int(event['total']))
                    completed = int(event.get('completed', previous.get('completed', 0)))
                    layers[event['digest']] = {
                        'total': total, 'completed': max(0, min(completed, total)),
                    }
                status = 'complete' if event.get('status') == 'success' else 'running'
                if not current.update(layers=layers, status=status, updated_at=timezone.now()):
                    return
                if status == 'complete':
                    return
        current.update(status='failed', message='انقطع اتصال Ollama قبل اكتمال التنزيل.', updated_at=timezone.now())
    except (OSError, ValueError, TimeoutError) as failure:
        current.update(status='failed', message=str(failure), updated_at=timezone.now())
    finally:
        connections.close_all()


@transaction.atomic
def start_download(name):
    download, _ = ModelDownload.objects.get_or_create(name=name)
    download = ModelDownload.objects.select_for_update().get(pk=download.pk)
    if download.status == 'running':
        return download
    run_id = uuid4()
    download.status = 'running'
    download.run_id = run_id
    download.message = ''
    download.layers = {}
    download.save()
    transaction.on_commit(lambda: Thread(target=run_download, args=(download.pk, run_id), daemon=True).start())
    return download
