FROM node:18-alpine

# Install dependencies for native modules
RUN apk add --no-cache git python3 make g++

WORKDIR /app

# Copy project files
COPY . .

CMD ["npx", "hardhat", "test"]
