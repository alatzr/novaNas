FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    nodejs npm ffmpeg curl iputils-ping ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir yt-dlp curl_cffi pycryptodomex Pillow

WORKDIR /opt/ncm-api
RUN npm init -y && npm install @neteasecloudmusicapienhanced/api --no-audit --no-fund
RUN printf 'const fs=require("fs"),os=require("os"),path=require("path");\nprocess.env.HOST="127.0.0.1";process.env.PORT="3000";\nconst p=path.resolve(os.tmpdir(),"anonymous_token");if(!fs.existsSync(p))fs.writeFileSync(p,"");\nconst g=require("@neteasecloudmusicapienhanced/api/generateConfig");\nconst {serveNcmApi}=require("@neteasecloudmusicapienhanced/api/server");\n(async()=>{try{await g();}catch(e){}await serveNcmApi({checkVersion:false,port:3000,host:"127.0.0.1"});})();\n' > /opt/ncm-api/start.js

WORKDIR /app
COPY . /app

ENV NOVANAS_ROOT=/data/nas
ENV NOVANAS_PORT=8888
EXPOSE 8888

CMD sh -c "mkdir -p /data/nas/Movies /data/nas/Music /data/nas/Photos /data/nas/Comics /data/nas/Games /data/nas/Documents && node /opt/ncm-api/start.js > /tmp/ncm.log 2>&1 & sleep 2 && exec python3 /app/server.py"
