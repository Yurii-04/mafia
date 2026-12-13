# Whisper на ПК з RTX 3060: розпізнавання мови для гри

Гра надсилає запис твоєї промови (16 kHz mono WAV) на `whisper-server`, а той повертає текст.
Модель: **large-v3-turbo**, займає близько 1.5–2 GB відеопам'яті й розпізнає хвилину мови за 1–2 секунди.

## 1. Перевір, що є місце на відеокарті

```bash
nvidia-smi --query-gpu=name,memory.used,memory.total --format=csv
```

Потрібно щонайменше 2 GB вільних (поруч уже працює llama-server з TTS).

## 2. Інструменти для збирання

Fedora:

```bash
sudo dnf install -y git cmake gcc-c++ make
nvcc --version
```

llama.cpp з CUDA в тебе вже зібраний, тож CUDA Toolkit, найімовірніше, уже стоїть. Якщо `nvcc` не
знайдено, він зазвичай лежить у `/usr/local/cuda/bin`:

```bash
export PATH=/usr/local/cuda/bin:$PATH
```

Якщо його немає зовсім, постав `cuda-toolkit` з репозиторію NVIDIA для Fedora
(драйвер з RPM Fusion містить лише бібліотеки, без `nvcc`).

Часта проблема Fedora: GCC новіший, ніж підтримує `nvcc` («unsupported GNU version»). Тоді збирай
з тими самими прапорцями, що й llama.cpp, наприклад `-DCMAKE_CUDA_HOST_COMPILER=<старший g++>`.
Подивитися, з якими прапорцями збирали llama.cpp, можна так:
`grep CUDA_HOST_COMPILER ~/llama.cpp/build/CMakeCache.txt`.

## 3. Зібрати whisper.cpp з CUDA

```bash
cd ~
git clone https://github.com/ggml-org/whisper.cpp
cd whisper.cpp
cmake -B build -DGGML_CUDA=1
cmake --build build -j --config Release
```

## 4. Завантажити модель

```bash
sh ./models/download-ggml-model.sh large-v3-turbo
ls models/*.bin
```

Очікуваний файл: `models/ggml-large-v3-turbo.bin`. Якщо скрипт назвав його інакше, підстав свою назву нижче.

## 5. Запустити сервер

```bash
./build/bin/whisper-server --host 0.0.0.0 --port 3041 -m models/ggml-large-v3-turbo.bin
```

Перевірка на самому ПК (у репозиторії є тестовий запис):

```bash
curl -F file=@samples/jfk.wav -F response_format=json http://127.0.0.1:3041/inference
```

Має повернутися `{"text": " And so my fellow Americans..."}`.

Відкрий порт у файрволі (на Fedora це firewalld; для TTS на 3040 ти, мабуть, робив те саме):

```bash
sudo firewall-cmd --permanent --add-port=3041/tcp
sudo firewall-cmd --reload
```

## 6. На Маку

У `.env` гри додай рядок і перезапусти dev-сервер:

```
WHISPER_URL=http://192.168.0.168:3041
```

Перевірка з Мака:

```bash
curl http://192.168.0.168:3041/health
```

У грі натисни мікрофон у формі промови, скажи текст і натисни ще раз: текст з'явиться в полі за кілька секунд.

## 7. (Необов'язково) Автозапуск разом із ПК

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/whisper.service <<'EOF'
[Unit]
Description=whisper.cpp server for the mafia game
After=network-online.target

[Service]
WorkingDirectory=%h/whisper.cpp
ExecStart=%h/whisper.cpp/build/bin/whisper-server --host 0.0.0.0 --port 3041 -m models/ggml-large-v3-turbo.bin
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now whisper
sudo loginctl enable-linger "$USER"
```

Логи: `journalctl --user -u whisper -f`.
